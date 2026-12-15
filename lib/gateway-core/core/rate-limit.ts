// ============================================================================
// Rate limiting — per-identity token bucket (gateway-level abuse guard)
// ============================================================================
// Separate from provider-side 429 handling: this protects the GATEWAY and its
// budget before any provider call is attempted. In-memory + bounded; swap for
// a distributed limiter in multi-instance production deployments.
// ============================================================================

export interface TokenBucketConfig {
  /** Sustained refill rate, tokens per minute. Default 30. */
  refillPerMinute: number;
  /** Bucket capacity (burst). Default = refillPerMinute. */
  burst?: number;
  now?: () => number;
}

export interface RateLimitDecision {
  allowed: boolean;
  tokensRemaining: number;
  /** Present when denied: how long until the next token (ms, rounded up). */
  retryAfterMs?: number;
}

interface Bucket {
  tokens: number;
  lastRefillAt: number;
}

export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly config: { refillPerMinute: number; burst: number; now: () => number };
  private readonly maxTrackedKeys = 10_000;

  constructor(config?: Partial<Omit<TokenBucketConfig, 'now'>> & { now?: () => number }) {
    const refillPerMinute = Math.max(1, config?.refillPerMinute ?? 30);
    this.config = {
      refillPerMinute,
      burst: Math.max(1, config?.burst ?? refillPerMinute),
      now: config?.now ?? Date.now,
    };
  }

  check(key: string, cost = 1): RateLimitDecision {
    // Bound memory: crude eviction of stale buckets when over the cap.
    if (!this.buckets.has(key) && this.buckets.size >= this.maxTrackedKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }

    const now = this.config.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.config.burst, lastRefillAt: now };
      this.buckets.set(key, bucket);
    }

    const elapsed = Math.max(0, now - bucket.lastRefillAt);
    const refillRatePerMs = this.config.refillPerMinute / 60_000;
    bucket.tokens = Math.min(this.config.burst, bucket.tokens + elapsed * refillRatePerMs);
    bucket.lastRefillAt = now;

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return { allowed: true, tokensRemaining: Math.floor(bucket.tokens) };
    }

    const deficit = cost - bucket.tokens;
    return {
      allowed: false,
      tokensRemaining: Math.floor(bucket.tokens),
      retryAfterMs: Math.ceil(deficit / refillRatePerMs),
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
