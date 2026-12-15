// ============================================================================
// Idempotency — duplicate-request prevention (in-flight sharing + replay)
// ============================================================================
// Why: the brief forbids "automatically repeat potentially completed billable
// requests". Idempotency keys let CLIENTS opt into safe retries: the same key
// shares one in-flight execution (no double billing on concurrent retries)
// and replays the cached SUCCESS response within the TTL. Failures are never
// cached — a failed call is safe to retry.
//
// In-memory and bounded; for multi-instance production deployments swap in a
// shared store implementing the same two functions.
// ============================================================================

/** Same key + different payload, or other key misuse. Mapped to HTTP 409. */
export class IdempotencyConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

export interface IdempotencyConfig {
  ttlMs?: number; // default 10 minutes
  maxEntries?: number; // default 500
  now?: () => number;
}

export interface IdempotencyRecord<T> {
  value: T;
  replayed: boolean;
  payloadHash: string;
}

interface Stored<T> {
  kind: 'inflight' | 'done';
  promise?: Promise<T>;
  value?: T;
  expiresAt: number;
  payloadHash: string;
}

export class IdempotencyStore<T> {
  private readonly store = new Map<string, Stored<T>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(config?: IdempotencyConfig) {
    this.ttlMs = config?.ttlMs ?? 10 * 60_000;
    this.maxEntries = config?.maxEntries ?? 500;
    this.now = config?.now ?? Date.now;
  }

  /**
   * Execute `fn` under the idempotency key.
   * - Same key + same payloadHash while in flight → callers share the promise.
   * - Same key + same payloadHash after success → cached value replayed (no re-execution).
   * - Same key + DIFFERENT payloadHash → conflict (client bug; refuse, 409 at HTTP layer).
   * - Failures are NOT cached.
   */
  async execute(key: string, payloadHash: string, fn: () => Promise<T>): Promise<IdempotencyRecord<T>> {
    this.sweep();
    const existing = this.store.get(key);

    if (existing && existing.expiresAt > this.now()) {
      if (existing.payloadHash !== payloadHash) {
        throw new IdempotencyConflictError(
          `Idempotency key conflict: key "${redactKey(key)}" was already used with a different request payload.`
        );
      }
      if (existing.kind === 'inflight' && existing.promise) {
        const value = await existing.promise;
        return { value, replayed: true, payloadHash };
      }
      if (existing.kind === 'done' && existing.value !== undefined) {
        return { value: existing.value, replayed: true, payloadHash };
      }
    }

    const promise = fn().then(
      (value) => {
        const slot = this.store.get(key);
        if (slot) {
          slot.kind = 'done';
          slot.value = value;
          slot.promise = undefined;
        }
        return value;
      },
      (err) => {
        // Failure: remove so the client may retry safely.
        this.store.delete(key);
        throw err;
      }
    );

    this.store.set(key, { kind: 'inflight', promise, expiresAt: this.now() + this.ttlMs, payloadHash });
    this.enforceBound();
    const value = await promise;
    return { value, replayed: false, payloadHash };
  }

  /** In-flight counter for the SAME key (used by tests to prove sharing). */
  isInFlight(key: string): boolean {
    const slot = this.store.get(key);
    return slot?.kind === 'inflight' && slot.promise !== undefined;
  }

  size(): number {
    this.sweep();
    return this.store.size;
  }

  private enforceBound(): void {
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      const slot = this.store.get(oldest);
      if (slot?.kind === 'inflight') break; // never drop live executions
      this.store.delete(oldest);
    }
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, slot] of this.store) {
      if (slot.kind !== 'inflight' && slot.expiresAt <= now) this.store.delete(key);
    }
  }
}

function redactKey(key: string): string {
  return key.length > 8 ? `${key.slice(0, 8)}…` : key;
}

/** Cheap deterministic payload hash (FNV-1a) — collision-safe enough for replay guards. */
export function payloadHashOf(...parts: string[]): string {
  let h = 0x811c9dc5;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      h ^= part.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x1f;
  }
  return (h >>> 0).toString(36);
}
