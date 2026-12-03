// ============================================================================
// Normalized errors + failure classification
// ============================================================================
// Every provider adapter and every engine step classifies failures through
// here, so retry / fallback / cooldown decisions are made from ONE table.
// Error messages are sanitized: adapters never embed credentials, and
// redactSecrets() scrubs anything that looks like a key before an error
// leaves the server.
// ============================================================================

import type { FailureClass, FailureProfile } from './types';

/** Stable, exhaustive policy table. The engine reads ONLY this. */
export const FAILURE_PROFILES: Record<FailureClass, FailureProfile> = {
  rate_limited: {
    sameTargetRetryable: true,
    fallbackable: true,
    cooldownMs: 30_000,
    clientHttpStatus: 502,
    clientCode: 'ai_rate_limited_upstream',
  },
  quota_exhausted: {
    sameTargetRetryable: false,
    fallbackable: true,
    cooldownMs: 10 * 60_000,
    clientHttpStatus: 502,
    clientCode: 'ai_quota_exhausted_upstream',
  },
  auth_failure: {
    sameTargetRetryable: false,
    fallbackable: true,
    cooldownMs: 15 * 60_000,
    clientHttpStatus: 502,
    clientCode: 'ai_auth_failure_upstream',
  },
  model_not_found: {
    sameTargetRetryable: false,
    fallbackable: true,
    cooldownMs: 30 * 60_000,
    clientHttpStatus: 502,
    clientCode: 'ai_model_not_found_upstream',
  },
  provider_error: {
    sameTargetRetryable: true,
    fallbackable: true,
    cooldownMs: 20_000,
    clientHttpStatus: 502,
    clientCode: 'ai_provider_error',
  },
  invalid_request: {
    sameTargetRetryable: false,
    fallbackable: false,
    cooldownMs: 0,
    clientHttpStatus: 400,
    clientCode: 'ai_request_invalid',
  },
  context_length_exceeded: {
    sameTargetRetryable: false,
    fallbackable: true,
    cooldownMs: 0,
    clientHttpStatus: 413,
    clientCode: 'ai_context_length_exceeded',
  },
  content_policy: {
    // Deliberately NOT fallbackable: trying other providers with the same
    // input would amount to bypassing usage restrictions.
    sameTargetRetryable: false,
    fallbackable: false,
    cooldownMs: 24 * 60 * 60_000,
    clientHttpStatus: 422,
    clientCode: 'ai_content_policy',
  },
  ambiguous_timeout: {
    // Potentially billable — never silently repeat on the same target.
    sameTargetRetryable: false,
    fallbackable: true, // engine additionally gates this behind a policy flag
    cooldownMs: 30_000,
    clientHttpStatus: 504,
    clientCode: 'ai_timeout',
  },
  transient_network: {
    sameTargetRetryable: true,
    fallbackable: true,
    cooldownMs: 10_000,
    clientHttpStatus: 502,
    clientCode: 'ai_network_error',
  },
  invalid_output: {
    sameTargetRetryable: true,
    fallbackable: true,
    cooldownMs: 0,
    clientHttpStatus: 502,
    clientCode: 'ai_invalid_output',
  },
  circuit_open: {
    sameTargetRetryable: false,
    fallbackable: true,
    cooldownMs: 0,
    clientHttpStatus: 502,
    clientCode: 'ai_circuit_open',
  },
  unknown: {
    sameTargetRetryable: false,
    fallbackable: true,
    cooldownMs: 15_000,
    clientHttpStatus: 502,
    clientCode: 'ai_unavailable',
  },
};

const HTTP_STATUS_CLASS: Record<number, FailureClass> = {
  400: 'invalid_request',
  401: 'auth_failure',
  402: 'quota_exhausted',
  403: 'auth_failure',
  404: 'model_not_found',
  408: 'ambiguous_timeout',
  413: 'context_length_exceeded',
  422: 'content_policy',
  429: 'rate_limited',
};

/** Body fragments (lower-cased) that upgrade a classification when present. */
const BODY_SIGNATURES: Array<{ match: string; cls: FailureClass }> = [
  { match: 'context length', cls: 'context_length_exceeded' },
  { match: 'context_length', cls: 'context_length_exceeded' },
  { match: 'maximum context', cls: 'context_length_exceeded' },
  { match: 'content policy', cls: 'content_policy' },
  { match: 'content_filter', cls: 'content_policy' },
  { match: 'quota', cls: 'quota_exhausted' },
  { match: 'insufficient', cls: 'quota_exhausted' },
  { match: 'billing', cls: 'quota_exhausted' },
  { match: 'rate limit', cls: 'rate_limited' },
];

/** Connection error codes that occur BEFORE a request is sent (unbillable). */
const PRE_SEND_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
]);

export interface ClassificationInput {
  /** HTTP status from the upstream provider, if any. */
  status?: number;
  /** Sanitized upstream body/error text (already stripped of secrets). */
  bodyText?: string;
  /** The thrown error, for abort/network detection. */
  cause?: unknown;
}

export function classifyFailure(input: ClassificationInput): FailureClass {
  const { status, bodyText, cause } = input;

  // 1. Transport-level signals first.
  if (cause instanceof Error) {
    if (cause.name === 'AbortError' || cause.name === 'TimeoutError') {
      return 'ambiguous_timeout';
    }
    if (cause.message === 'fetch failed') {
      const code = (cause as Error & { cause?: { code?: string } }).cause?.code;
      if (code && PRE_SEND_ERROR_CODES.has(code)) return 'transient_network';
      return 'transient_network';
    }
  }

  // 2. Body signatures can refine (e.g. 400 with a context-length message).
  const lower = (bodyText ?? '').toLowerCase();
  for (const sig of BODY_SIGNATURES) {
    if (lower.includes(sig.match)) return sig.cls;
  }

  // 3. Status-based classification.
  if (status !== undefined) {
    const byStatus = HTTP_STATUS_CLASS[status];
    if (byStatus) return byStatus;
    if (status >= 500 && status <= 599) return 'provider_error';
  }

  return 'unknown';
}

/** Parse a Retry-After header (seconds or HTTP-date) into ms, or null. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Number(trimmed) * 1000);
  }
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - now);
  }
  return null;
}

/** Normalized error thrown/carried by adapters and the engine. */
export class NormalizedAIError extends Error {
  readonly class: FailureClass;
  readonly providerId?: string;
  readonly model?: string;
  readonly httpStatus?: number;
  /** Parsed Retry-After from the upstream response, if any. */
  readonly retryAfterMs?: number;
  readonly profile: FailureProfile;

  constructor(params: {
    class: FailureClass;
    message: string;
    providerId?: string;
    model?: string;
    httpStatus?: number;
    retryAfterMs?: number;
  }) {
    super(redactSecrets(params.message));
    this.name = 'NormalizedAIError';
    this.class = params.class;
    this.providerId = params.providerId;
    this.model = params.model;
    this.httpStatus = params.httpStatus;
    this.retryAfterMs = params.retryAfterMs;
    this.profile = FAILURE_PROFILES[params.class];
  }
}

export function isNormalizedAIError(err: unknown): err is NormalizedAIError {
  return err instanceof NormalizedAIError;
}

/**
 * Build a NormalizedAIError from an adapter-level HTTP failure.
 * `bodyText` MUST already be sanitized by the caller (see providers/base.ts).
 */
export function normalizeHttpFailure(params: {
  providerId: string;
  model: string;
  status: number;
  bodyText: string;
  retryAfterHeader?: string | null;
  now?: number;
}): NormalizedAIError {
  const cls = classifyFailure({ status: params.status, bodyText: params.bodyText });
  const retryAfterMs = parseRetryAfter(params.retryAfterHeader, params.now);
  const shortBody = params.bodyText.slice(0, 300);
  return new NormalizedAIError({
    class: cls,
    providerId: params.providerId,
    model: params.model,
    httpStatus: params.status,
    retryAfterMs: retryAfterMs ?? undefined,
    message: `${params.providerId} responded ${params.status} (${cls})${shortBody ? `: ${shortBody}` : ''}`,
  });
}

export function normalizeThrownError(params: {
  providerId: string;
  model: string;
  error: unknown;
}): NormalizedAIError {
  const cls = classifyFailure({ cause: params.error });
  const raw = params.error instanceof Error ? params.error.message : String(params.error);
  return new NormalizedAIError({
    class: cls,
    providerId: params.providerId,
    model: params.model,
    message: `${params.providerId} request failed (${cls}): ${redactSecrets(raw)}`,
  });
}

// ---------------------------------------------------------------------------
// Secret redaction
// ---------------------------------------------------------------------------

const KEY_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /Bearer\s+\S+/gi,
  /api[_-]?key["'\s:=]+\S+/gi,
];

/** Registered key values are scrubbed verbatim via registerSecretValue(). */
const registeredSecrets = new Set<string>();

export function registerSecretValue(value: string): void {
  if (value && value.length >= 6) registeredSecrets.add(value);
}

export function redactSecrets(text: string): string {
  let out = text;
  for (const secret of registeredSecrets) {
    out = out.split(secret).join('[redacted]');
  }
  for (const pattern of KEY_PATTERNS) {
    out = out.replace(pattern, '[redacted]');
  }
  return out;
}

/** For tests / diagnostics. */
export function clearRegisteredSecrets(): void {
  registeredSecrets.clear();
}

// ---------------------------------------------------------------------------
// Configuration errors (fail loudly at construction, never at request time)
// ---------------------------------------------------------------------------

export class GatewayConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GatewayConfigError';
  }
}

export class NoCandidatesError extends Error {
  readonly details: string[];
  constructor(details: string[]) {
    super(
      `No eligible AI candidate remained for the requested task after capability/health filtering. ` +
        `Details: ${details.join('; ') || 'empty routing chain'}`
    );
    this.name = 'NoCandidatesError';
    this.details = details;
  }
}
