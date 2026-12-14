// ============================================================================
// Route handler factories — framework-agnostic (Web Request/Response)
// ============================================================================
// These factories produce plain (Request) => Promise<Response> functions.
// Next.js App Router route handlers are exactly this signature, so the
// example routes simply re-export them. No framework code is imported here,
// which keeps the module testable without `next` installed.
//
// Security posture:
//   • production mode REQUIRES an authenticate callback (enforced at
//     construction) — no anonymous production traffic.
//   • frontend_only mode falls back to an explicit dev identity.
//   • per-identity token-bucket rate limiting before any provider work.
//   • input validation via Zod + gateway-level InputLimits.
//   • idempotency replay for POST /chat (successes only).
//   • secrets never enter any response (redaction happens in errors.ts).
// ============================================================================

import { AIGateway } from '../core/gateway';
import { GatewayConfigError } from '../core/errors';
import { payloadHashOf } from '../core/idempotency';
import { errorResponse, errorToResponse, okEnvelope } from './envelope';
import { chatRequestSchema, generateRequestSchema, zodIssues } from '../schemas/api';
import type { ChatRequest, GenerateRequest } from '../schemas/api';
import { generateRequestId } from '../core/context';
import type { CallerIdentity, GatewayMeta } from '../core/types';

export interface RouteHandlersConfig {
  gateway: AIGateway;
  /**
   * Production mode: REQUIRED. Wire this to your auth system (e.g. verify a
   * Supabase session from cookies and return the user identity). Returning
   * null means 401.
   * Frontend-only mode: optional; defaults to a local dev identity.
   */
  authenticate?: (req: Request) => Promise<CallerIdentity | null> | CallerIdentity | null;
  /** Default: allow in frontend_only, deny in production. */
  authorizeUsageRead?: (identity: CallerIdentity) => boolean | Promise<boolean>;
}

export interface AiRouteHandlers {
  chat: (req: Request) => Promise<Response>;
  generate: (req: Request) => Promise<Response>;
  stream: (req: Request) => Promise<Response>;
  status: (req: Request) => Promise<Response>;
  config: (req: Request) => Promise<Response>;
  health: (req: Request) => Promise<Response>;
  usage: (req: Request) => Promise<Response>;
}

const DEV_IDENTITY: CallerIdentity = {
  id: 'dev-local',
  role: 'member',
  label: 'Frontend-only dev identity',
};

export function createAiRouteHandlers(config: RouteHandlersConfig): AiRouteHandlers {
  const { gateway } = config;
  if (gateway.mode === 'production' && !config.authenticate) {
    throw new GatewayConfigError(
      'Production mode requires an authenticate callback in createAiRouteHandlers. Anonymous AI traffic is not permitted.'
    );
  }

  async function resolveIdentity(req: Request): Promise<CallerIdentity | null> {
    if (config.authenticate) {
      return config.authenticate(req);
    }
    return gateway.mode === 'frontend_only' ? DEV_IDENTITY : null;
  }

  function requestIdOf(req: Request, body?: { idempotencyKey?: string }): string {
    const header = req.headers.get('x-request-id');
    if (header && header.length >= 8 && header.length <= 128) return header;
    return generateRequestId();
  }

  async function readJsonBody(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return { ok: false, response: errorResponse({
        requestId: requestIdOf(req),
        mode: gateway.mode,
        mock: gateway.mode === 'frontend_only',
        status: 400,
        code: 'validation_error',
        message: 'Request body must be valid JSON.',
      }) };
    }
    return { ok: true, body: raw };
  }

  async function guard<T>(req: Request, fn: (ctx: GuardContext) => Promise<Response>): Promise<Response> {
    const requestId = requestIdOf(req);
    const mock = gateway.mode === 'frontend_only';

    const identity = await resolveIdentity(req);
    if (!identity) {
      return errorResponse({
        requestId, mode: gateway.mode, mock,
        status: 401, code: 'unauthorized',
        message: 'Authentication required.',
      });
    }

    const limit = gateway.rateLimiter.check(identity.id);
    if (!limit.allowed) {
      return errorResponse({
        requestId, mode: gateway.mode, mock,
        status: 429, code: 'rate_limited',
        message: 'Gateway rate limit exceeded for this identity.',
        headers: { 'Retry-After': String(Math.ceil((limit.retryAfterMs ?? 1000) / 1000)) },
      });
    }

    try {
      return await fn({ requestId, identity, mock });
    } catch (error) {
      return errorToResponse({
        error,
        requestId,
        mode: gateway.mode,
        mock,
        log: (message, meta) => gatewayLogger(message, meta),
      });
    }
  }

  const gatewayLogger = (message: string, meta?: Record<string, unknown>): void => {
    // Handlers don't own the gateway logger directly; route through console
    // at warn level with only metadata (never prompt content).
    console.warn(`[ai-gateway] ${message}`, meta ?? '');
  };

  interface GuardContext {
    requestId: string;
    identity: CallerIdentity;
    mock: boolean;
  }

  // ------------------------------------------------------------------ chat --

  async function runChat(req: Request, ctx: GuardContext): Promise<Response> {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = chatRequestSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 400, code: 'validation_error',
        message: 'Request failed validation.',
        details: zodIssues(parsed.error),
      });
    }
    const body: ChatRequest = parsed.data;

    // Idempotency (text endpoint only): share in-flight, replay successes.
    const key = req.headers.get('idempotency-key') ?? body.idempotencyKey;
    const run = () =>
      gateway.generateText(
        {
          taskType: body.taskType,
          prompt: body.prompt,
          systemPrompt: body.systemPrompt,
          image: body.image,
          temperature: body.temperature,
          override: body.override,
        },
        { requestId: ctx.requestId, identity: ctx.identity }
      );

    if (!key) {
      const result = await run();
      return okEnvelope({
        requestId: ctx.requestId,
        mode: gateway.mode,
        mock: result.mock,
        data: { text: result.text, taskType: result.taskType },
        meta: result,
      });
    }

    const payloadHash = payloadHashOf(body.taskType, body.prompt, body.systemPrompt ?? '', body.image?.base64 ?? '', JSON.stringify(body.override ?? null));
    const record = await gateway.idempotency.execute(key, payloadHash, run);
    return okEnvelope({
      requestId: ctx.requestId,
      mode: gateway.mode,
      mock: record.value.mock,
      data: { text: record.value.text, taskType: record.value.taskType },
      meta: record.value,
      headers: record.replayed ? { 'Idempotent-Replay': 'true' } : undefined,
    });
  }

  // --------------------------------------------------------------- generate --

  async function runGenerate(req: Request, ctx: GuardContext): Promise<Response> {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = generateRequestSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 400, code: 'validation_error',
        message: 'Request failed validation.',
        details: zodIssues(parsed.error),
      });
    }
    const body: GenerateRequest = parsed.data;

    // NOTE: the response schema is caller-defined; the example wire format is
    // { taskType, schemaHint, ...base }. Hosts pass their own zod schema —
    // see examples/nextjs-app-router/app/api/ai/generate/route.ts.
    const schemaField = (parsedBody.body as { responseSchema?: unknown }).responseSchema;
    if (!schemaField || typeof schemaField !== 'object') {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 400, code: 'validation_error',
        message: 'responseSchema (a zod schema passed programmatically or a registered named schema) is required for structured generation.',
      });
    }

    // Structured generation needs the host's zod schema object, which cannot
    // arrive over JSON. Hosts register named schemas; unknown names are 400.
    const registered = namedStructuredSchemas.get(String((schemaField as { name?: unknown }).name ?? ''));
    if (!registered) {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 400, code: 'validation_error',
        message: `Unknown responseSchema name "${String((schemaField as { name?: unknown }).name ?? '')}". Register it via registerStructuredSchema().`,
      });
    }

    const result = await gateway.generateStructured({
      taskType: body.taskType,
      prompt: body.prompt,
      systemPrompt: body.systemPrompt,
      image: body.image,
      temperature: body.temperature,
      override: body.override,
      schema: registered.schema,
      schemaHint: body.schemaHint ?? registered.hint,
    }, { requestId: ctx.requestId, identity: ctx.identity });

    return okEnvelope({
      requestId: ctx.requestId,
      mode: gateway.mode,
      mock: result.mock,
      data: { data: result.data, taskType: result.taskType, schemaName: registered.name },
      meta: result,
    });
  }

  // ----------------------------------------------------------------- stream --

  async function runStream(req: Request, ctx: GuardContext): Promise<Response> {
    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = chatRequestSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 400, code: 'validation_error',
        message: 'Request failed validation.',
        details: zodIssues(parsed.error),
      });
    }
    const body: ChatRequest = parsed.data;

    const { requestId, stream, meta } = await gateway.streamText(
      {
        taskType: body.taskType,
        prompt: body.prompt,
        systemPrompt: body.systemPrompt,
        image: body.image,
        temperature: body.temperature,
        override: body.override,
      },
      { requestId: ctx.requestId, identity: ctx.identity }
    );

    const encoder = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (payload: string): void => {
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        };
        try {
          for await (const chunk of stream) {
            send(JSON.stringify({ delta: chunk.delta }));
          }
          const m = await meta;
          send(JSON.stringify({ done: true, requestId, meta: m ? publicMetaOf(m) : null }));
        } catch (error) {
          const mapped = errorToResponse({
            error,
            requestId,
            mode: gateway.mode,
            mock: ctx.mock,
            log: gatewayLogger,
          });
          const payload = await mapped.json().catch(() => null);
          send(JSON.stringify({ done: false, error: (payload as { error?: unknown } | null)?.error ?? { code: 'ai_unavailable', message: 'Streaming failed.' } }));
        } finally {
          controller.close();
        }
      },
    });

    return new Response(sse, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Request-Id': requestId,
      },
    });
  }

  function publicMetaOf(meta: GatewayMeta) {
    return {
      providerId: meta.providerId,
      model: meta.model,
      tokensUsed: meta.tokensUsed,
      latencyMs: meta.latencyMs,
      fallbackUsed: meta.fallbackUsed,
      degraded: meta.degraded,
    };
  }

  // ----------------------------------------------------------- status/config --

  async function runStatus(req: Request, ctx: GuardContext): Promise<Response> {
    // Status reveals infrastructure shape — require auth in production.
    if (gateway.mode === 'production' && ctx.identity.role === 'guest') {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 403, code: 'forbidden', message: 'Insufficient role for gateway status.',
      });
    }
    return okEnvelope({
      requestId: ctx.requestId,
      mode: gateway.mode,
      mock: ctx.mock,
      data: gateway.status(),
    });
  }

  async function runConfig(req: Request, _ctx: GuardContext): Promise<Response> {
    return okEnvelope({
      requestId: requestIdOf(req),
      mode: gateway.mode,
      mock: gateway.mode === 'frontend_only',
      data: gateway.configReport(),
    });
  }

  // ------------------------------------------------------------------ health --

  async function runHealth(req: Request, ctx: GuardContext): Promise<Response> {
    const status = gateway.status();
    const total = status.providers.length;
    const enabled = status.providers.filter((p) => p.enabled).length;
    const openCircuits = gateway.healthReport().filter((h) => h.circuit === 'open').length;
    return okEnvelope({
      requestId: ctx.requestId,
      mode: gateway.mode,
      mock: ctx.mock,
      data: {
        healthy: openCircuits === 0 && enabled > 0,
        mode: gateway.mode,
        providersTotal: total,
        providersEnabled: enabled,
        openCircuits,
      },
    });
  }

  // ------------------------------------------------------------------- usage --

  async function runUsage(req: Request, ctx: GuardContext): Promise<Response> {
    let allowed = gateway.mode === 'frontend_only';
    if (config.authorizeUsageRead) {
      allowed = await config.authorizeUsageRead(ctx.identity);
    }
    if (!allowed) {
      return errorResponse({
        requestId: ctx.requestId, mode: gateway.mode, mock: ctx.mock,
        status: 403, code: 'forbidden', message: 'Usage data access is not authorized for this identity.',
      });
    }
    const summary = await gateway.usageSummary();
    return okEnvelope({
      requestId: ctx.requestId,
      mode: gateway.mode,
      mock: ctx.mock,
      data: summary,
    });
  }

  return {
    chat: (req) => guard(req, (ctx) => runChat(req, ctx)),
    generate: (req) => guard(req, (ctx) => runGenerate(req, ctx)),
    stream: (req) => guard(req, (ctx) => runStream(req, ctx)),
    status: (req) => guard(req, (ctx) => runStatus(req, ctx)),
    config: (req) => guard(req, (ctx) => runConfig(req, ctx)),
    health: (req) => guard(req, (ctx) => runHealth(req, ctx)),
    usage: (req) => guard(req, (ctx) => runUsage(req, ctx)),
  };
}

// ---------------------------------------------------------------------------
// Named structured schemas — structured generation needs a ZOD SCHEMA OBJECT,
// which cannot travel over JSON. Hosts register named schemas at startup and
// requests reference them by name. (Direct gateway.generateStructured() calls
// accept schema objects inline — this registry exists for the HTTP API.)
// ---------------------------------------------------------------------------

const namedStructuredSchemas = new Map<string, { schema: Parameters<AIGateway['generateStructured']>[0]['schema']; hint?: string; name: string }>();

export function registerStructuredSchema(name: string, schema: Parameters<AIGateway['generateStructured']>[0]['schema'], hint?: string): void {
  namedStructuredSchemas.set(name, { schema, hint, name });
}

export function clearRegisteredStructuredSchemas(): void {
  namedStructuredSchemas.clear();
}
