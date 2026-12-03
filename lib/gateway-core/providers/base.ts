// ============================================================================
// Provider adapter base helpers — HTTP with timeout, safe error bodies, usage
// ============================================================================
// Shared plumbing for every HTTP-based adapter. Nothing here knows the
// request/response shape of a specific provider — that lives in each adapter.
// ============================================================================

import { redactSecrets, registerSecretValue, normalizeHttpFailure } from '../core/errors';
import type { NormalizedAIError } from '../core/errors';
import type { ProviderImageInput, TokenUsage } from '../core/types';

export class AdapterConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdapterConfigError';
  }
}

/** Validate + register an API key so redactSecrets() can scrub it everywhere. */
export function requireApiKey(id: string, apiKey: string | undefined): string {
  if (!apiKey || apiKey.trim().length < 8) {
    throw new AdapterConfigError(
      `Provider "${id}" is missing a valid API key. It stays DISABLED until credentials are provided.`
    );
  }
  registerSecretValue(apiKey.trim());
  return apiKey.trim();
}

export function requireBaseUrl(id: string, baseUrl: string | undefined): string {
  if (!baseUrl) {
    throw new AdapterConfigError(`Provider "${id}" is missing a base URL.`);
  }
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(baseUrl);
  if (!/^https:\/\//i.test(baseUrl) && !isLocal) {
    throw new AdapterConfigError(
      `Provider "${id}" base URL must use HTTPS (localhost HTTP is allowed for local gateways): "${baseUrl}"`
    );
  }
  return baseUrl.replace(/\/+$/, '');
}

/** fetch + hard timeout via AbortController. Rejects with an AbortError on timeout. */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Read + sanitize an upstream error body. NEVER returned to clients verbatim. */
export async function safeErrorBody(response: Response): Promise<string> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  return truncate(redactSecrets(text));
}

export function truncate(text: string, max = 400): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max)}…` : single;
}

/** Normalize a non-OK upstream HTTP response into the shared error taxonomy. */
export async function httpFailureFromResponse(params: {
  providerId: string;
  model: string;
  response: Response;
  bodyText: string;
}): Promise<NormalizedAIError> {
  return normalizeHttpFailure({
    providerId: params.providerId,
    model: params.model,
    status: params.response.status,
    bodyText: params.bodyText,
    retryAfterHeader: params.response.headers.get('retry-after'),
  });
}

export function normalizeUsage(promptTokens: unknown, completionTokens: unknown): TokenUsage {
  const p = typeof promptTokens === 'number' && promptTokens > 0 ? Math.floor(promptTokens) : 0;
  const c = typeof completionTokens === 'number' && completionTokens > 0 ? Math.floor(completionTokens) : 0;
  return { promptTokens: p, completionTokens: c, totalTokens: p + c };
}

// Re-export the shared redaction helpers so sibling adapters can import them
// from one place (truncate is defined locally above).
export { redactSecrets, registerSecretValue } from '../core/errors';

/** Build multimodal content parts (text + optional image) in OpenAI style. */
export function openAiStyleContent(prompt: string, image?: ProviderImageInput): unknown {
  if (!image) return prompt;
  return [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.base64}` } },
  ];
}
