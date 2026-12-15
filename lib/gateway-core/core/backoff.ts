// ============================================================================
// Backoff computation — exponential with jitter, Retry-After aware, capped
// ============================================================================

export interface BackoffParams {
  /** 1-based attempt number for the SAME target. */
  attempt: number;
  baseMs: number;
  capMs: number;
  /** Upstream-provided Retry-After in ms — takes priority when present. */
  retryAfterMs?: number;
  /** Deterministic jitter source for tests (default: Math.random). */
  random?: () => number;
}

/**
 * Exponential backoff: base * 2^(attempt-1), +/- 20% jitter, capped at capMs.
 * When the upstream sent Retry-After we honor it (also capped — we will not
 * let an upstream ask us to sleep for hours; the candidate is cooled down
 * instead by the health registry).
 */
export function computeBackoffMs(params: BackoffParams): number {
  const random = params.random ?? Math.random;
  let ms: number;
  if (params.retryAfterMs !== undefined && params.retryAfterMs > 0) {
    ms = params.retryAfterMs;
  } else {
    const exponential = params.baseMs * Math.pow(2, Math.max(0, params.attempt - 1));
    const jitterFactor = 0.8 + random() * 0.4; // [0.8, 1.2)
    ms = exponential * jitterFactor;
  }
  return Math.max(0, Math.min(Math.round(ms), params.capMs));
}

/** Default sleep. Tests inject an instant replacement. */
export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
