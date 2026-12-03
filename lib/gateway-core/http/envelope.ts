// ============================================================================
// API envelopes — one consistent success/error shape for every endpoint
// ============================================================================
// Every response carries: ok, requestId, mode, mock, and either data or an
// error { code, message, details? }. AI failure codes come from the failure
// classification table, so clients can branch on them reliably.
// ============================================================================

import { FAILURE_PROFILES, isNormalizedAIError, redactSecrets } from '../core/errors';
import { NoCandidatesError } from '../core/errors';
import { IdempotencyConflictError } from '../core/idempotency';
import { GatewayConfigError } from '../core/errors';
import { OverrideNotAuthorizedError } from '../core/gateway';
import type { AiTaskType, GatewayMode, GatewayMeta } from '../core/types';

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  requestId: string;
  mode: GatewayMode;
  /** True when served by the mock provider (frontend_only mode). */
  mock: boolean;
  data?: T;
  meta?: PublicMeta;
  error?: ApiErrorBody;
}

export interface PublicMeta {
  providerId: string;
  model: string;
  tokensUsed: number;
  latencyMs: number;
  fallbackUsed: boolean;
  degraded: boolean;
  attempts: PublicAttempt[];
}

export interface PublicAttempt {
  attemptIndex: number;
  providerId: string;
  model: string;
  outcome: string;
  skipReason?: string;
  failureClass?: string;
  message?: string;
}

function publicMeta(meta: GatewayMeta): PublicMeta {
  return {
    providerId: meta.providerId,
    model: meta.model,
    tokensUsed: meta.tokensUsed,
    latencyMs: meta.latencyMs,
    fallbackUsed: meta.fallbackUsed,
    degraded: meta.degraded,
    attempts: meta.attempts.map((a) => ({
      attemptIndex: a.attemptIndex,
      providerId: a.providerId,
      model: a.model,
      outcome: a.outcome,
      skipReason: a.skipReason,
      failureClass: a.failureClass,
      message: a.message,
    })),
  };
}

export function jsonWithHeaders(body: unknown, init?: { status?: number; headers?: Record<string, string> }): Response {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(init?.headers ?? {}),
    },
  });
}

export function okEnvelope<T>(params: {
  requestId: string;
  mode: GatewayMode;
  mock: boolean;
  data: T;
  meta?: GatewayMeta;
  headers?: Record<string, string>;
  status?: number;
}): Response {
  const body: ApiEnvelope<T> = {
    ok: true,
    requestId: params.requestId,
    mode: params.mode,
    mock: params.mock,
    data: params.data,
    ...(params.meta ? { meta: publicMeta(params.meta) } : {}),
  };
  return jsonWithHeaders(body, { status: params.status, headers: params.headers });
}

export function errorResponse(params: {
  requestId: string;
  mode: GatewayMode;
  mock: boolean;
  status: number;
  code: string;
  message: string;
  details?: unknown;
  headers?: Record<string, string>;
}): Response {
  const body: ApiEnvelope<never> = {
    ok: false,
    requestId: params.requestId,
    mode: params.mode,
    mock: params.mock,
    error: {
      code: params.code,
      message: redactSecrets(params.message),
      ...(params.details !== undefined ? { details: params.details } : {}),
    },
  };
  return jsonWithHeaders(body, { status: params.status, headers: params.headers });
}

/**
 * Map any gateway-layer error to the envelope + HTTP status.
 * Classification codes come from FAILURE_PROFILES; framework/config errors
 * are mapped explicitly. Unknown errors become a sanitized 500.
 */
export function errorToResponse(params: {
  error: unknown;
  requestId: string;
  mode: GatewayMode;
  mock: boolean;
  log: (message: string, meta?: Record<string, unknown>) => void;
}): Response {
  const { error, requestId, mode, mock } = params;
  const base = { requestId, mode, mock };

  if (isNormalizedAIError(error)) {
    const profile = FAILURE_PROFILES[error.class];
    const headers: Record<string, string> = {};
    if (error.retryAfterMs && error.retryAfterMs > 0) {
      headers['Retry-After'] = String(Math.ceil(error.retryAfterMs / 1000));
    }
    return errorResponse({
      ...base,
      status: profile.clientHttpStatus,
      code: profile.clientCode,
      message: error.message,
      headers,
      details: {
        failureClass: error.class,
        providerId: error.providerId,
        model: error.model,
      },
    });
  }

  if (error instanceof OverrideNotAuthorizedError) {
    return errorResponse({ ...base, status: 403, code: 'override_not_authorized', message: error.message });
  }

  if (error instanceof NoCandidatesError) {
    return errorResponse({
      ...base,
      status: 503,
      code: 'ai_no_candidates',
      message: error.message,
      details: error.details,
    });
  }

  if (error instanceof IdempotencyConflictError) {
    return errorResponse({ ...base, status: 409, code: 'idempotency_conflict', message: error.message });
  }

  if (error instanceof GatewayConfigError) {
    params.log('gateway misconfiguration', { requestId, message: error.message });
    return errorResponse({
      ...base,
      status: 500,
      code: 'gateway_misconfigured',
      message: 'Gateway configuration error. No client action is possible.',
    });
  }

  params.log('unhandled gateway error', {
    requestId,
    message: error instanceof Error ? error.message : String(error),
  });
  return errorResponse({
    ...base,
    status: 500,
    code: 'internal_error',
    message: 'Unexpected gateway error. The request identifier can be used for tracing.',
  });
}
