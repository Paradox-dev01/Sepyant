// ============================================================================
// Request context + default logger
// ============================================================================
// Request IDs give every gateway call an end-to-end trace identity. Logs
// deliberately EXCLUDE prompt content: only sizes, hashes and routing
// metadata are logged (see the privacy note in README).
// ============================================================================

import type { AiTaskType, GatewayLogger, GatewayMode, GatewayRequestContext, LogLevel } from './types';

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};

export function createConsoleLogger(level: LogLevel): GatewayLogger {
  const threshold = LEVEL_ORDER[level];
  const emit = (fn: 'debug' | 'info' | 'warn' | 'error', min: number) => (msg: string, meta?: Record<string, unknown>) => {
    if (min < threshold) return;
    // NOTE: `msg` and `meta` are built by callers that already redact secrets
    // and exclude prompt bodies. The logger itself never receives prompts.
    const line = meta ? `[ai-gateway] ${msg} ${safeJson(meta)}` : `[ai-gateway] ${msg}`;
    if (fn === 'error') console.error(line);
    else if (fn === 'warn') console.warn(line);
    else if (fn === 'info') console.info(line);
    else console.debug(line);
  };
  return {
    debug: emit('debug', 10),
    info: emit('info', 20),
    warn: emit('warn', 30),
    error: emit('error', 40),
  };
}

function safeJson(meta: Record<string, unknown>): string {
  try {
    return JSON.stringify(meta);
  } catch {
    return '[unserializable meta]';
  }
}

/** Short, URL-safe hash for logging prompt fingerprints without content. */
export function fingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(36);
}

export function generateRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // Fallback for exotic runtimes — still unique enough for tracing.
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createRequestContext(params: {
  taskType: AiTaskType;
  mode: GatewayMode;
  requestId?: string;
  identityId?: string;
  logger: GatewayLogger;
  now?: () => number;
}): GatewayRequestContext {
  const now = params.now ?? Date.now;
  return {
    requestId: params.requestId ?? generateRequestId(),
    taskType: params.taskType,
    mode: params.mode,
    identityId: params.identityId,
    startedAt: now(),
    logger: params.logger,
  };
}
