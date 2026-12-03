// ============================================================================
// [GATEWAY DASHBOARD WIRING] Server singleton — the ONLY place the SEPYANT
// app constructs the standalone AI Gateway.
// ============================================================================
// Responsibilities (and nothing else — UI never touches this file):
//   1. Resolve the gateway mode (AI_GATEWAY_MODE, default frontend_only).
//   2. Build the task routing from SEPYANT's EXISTING model routing
//      (lib/ai/orchestrator.ts MODEL_ROUTING entries are the primaries — no
//      model IDs are invented; see CHAINS below).
//   3. FRONTEND-ONLY: createFrontendOnlyGateway() — the REAL gateway engine
//      over a mock provider. Every response it produces is mock-labeled by
//      the gateway itself (mock: true, "[MOCK]" text). No Supabase, no real
//      provider, no credentials involved.
//   4. PRODUCTION: loadGatewayConfigFromEnv() — real adapters only, built
//      from explicit env configuration. If nothing is configured, the gateway
//      stays null and the problem is surfaced to the dashboard honestly.
//   5. Apply dashboard routing preferences (frontend-only only) and provider
//      enablement through the gateway's OWN registry API.
//   6. Feed the shared RingBufferUsageTracker (pluggable UsageTracker
//      interface) so Logs/Analytics show per-attempt records.
// ============================================================================

import {
  AIGateway,
  createFrontendOnlyGateway,
  loadGatewayConfigFromEnv,
  buildTaskRouting,
  createConsoleLogger,
  type AiTaskType,
  type FrontendOnlyModelSpec,
  type GatewayConfigReport,
  type GatewayMode,
  type GatewayStatusReport,
  type TaskRoutingConfig,
  type TaskTarget,
  type UsageEntry,
  type UsageSummary,
} from '@/lib/gateway-core';
import { RingBufferUsageTracker } from './tracker';
import { getGatewayPreferences, setGatewayPreferences, type GatewayPreferences } from './preferences';
import type { DemoRequestOutcome, GatewayOptionsSnapshot } from './client-types';

// ---------------------------------------------------------------------------
// Routing chains — mirror SEPYANT's existing MODEL_ROUTING (lib/ai/orchestrator.ts).
// Primaries are exactly the current routing table entries; appended candidates
// are the other model IDs ALREADY configured in this codebase. The airforce
// provider exists in SEPYANT's registry but has no verified model ID configured
// anywhere, so it is deliberately NOT referenced here (no invented IDs).
// ---------------------------------------------------------------------------

const TEXT_CHAIN: TaskTarget[] = [
  { providerId: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' },
  { providerId: 'openrouter', model: 'qwen/qwen-2.5-72b-instruct:free' },
  { providerId: 'openrouter', model: 'google/gemini-2.0-flash-exp:free' },
];

const FAST_CHAIN: TaskTarget[] = [
  { providerId: 'openrouter', model: 'qwen/qwen-2.5-72b-instruct:free' },
  { providerId: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free' },
  { providerId: 'openrouter', model: 'google/gemini-2.0-flash-exp:free' },
];

// Only google/gemini-2.0-flash-exp:free is vision-capable among the configured
// models, so vision tasks keep a single-candidate chain.
const VISION_CHAIN: TaskTarget[] = [
  { providerId: 'openrouter', model: 'google/gemini-2.0-flash-exp:free' },
];

// Mock behaviors (frontend-only ONLY): scripted, bounded fail-first profiles so
// demo traffic exercises the REAL retry/backoff/fallback/cooldown paths. After
// warm-up every model succeeds — the system converges to healthy, which is
// exactly what the dashboard then displays.
const MOCK_MODEL_SPECS: FrontendOnlyModelSpec[] = [
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    capabilities: ['text', 'structured_json'],
    behavior: { latencyMs: 20, failFirst: { count: 2, kinds: ['rate_limited'] }, retryAfterSeconds: 1 },
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct:free',
    capabilities: ['text', 'structured_json'],
    behavior: { latencyMs: 18, failFirst: { count: 1, kinds: ['provider_error'] } },
  },
  {
    id: 'google/gemini-2.0-flash-exp:free',
    capabilities: ['text', 'structured_json', 'image_understanding'],
    behavior: { latencyMs: 24 },
  },
];

const RATE_LIMIT = { refillPerMinute: 30, burst: 30 } as const;

// ---------------------------------------------------------------------------
// globalThis state — survives hot reloads, one shared tracker across rebuilds
// ---------------------------------------------------------------------------

interface GatewayWiringState {
  prefsVersion: number;
  builtAtVersion: number;
  mode: GatewayMode;
  gateway: AIGateway | null;
  problem: string | null;
  tracker: RingBufferUsageTracker;
}

const globalRef = globalThis as unknown as { __sepyantGatewayWiring?: GatewayWiringState };

function resolveMode(): GatewayMode {
  return process.env.AI_GATEWAY_MODE === 'production' ? 'production' : 'frontend_only';
}

/** Reorder / trim chains according to dashboard prefs (stable, immutable). */
function applyPreferences(routing: TaskRoutingConfig, prefs: GatewayPreferences): TaskRoutingConfig {
  const out = {} as TaskRoutingConfig;
  for (const taskType of Object.keys(routing) as AiTaskType[]) {
    const route = routing[taskType];
    let chain = [...route.chain];

    if (prefs.preferredModel) {
      const idx = chain.findIndex((t) => t.model === prefs.preferredModel);
      if (idx > 0) chain = [chain[idx], ...chain.filter((_, i) => i !== idx)];
    }
    if (prefs.preferredProviderId) {
      const idx = chain.findIndex((t) => t.providerId === prefs.preferredProviderId);
      if (idx > 0) chain = [chain[idx], ...chain.filter((_, i) => i !== idx)];
    }
    if (!prefs.autoFallback) {
      chain = chain.slice(0, 1);
    } else if (chain.length > prefs.maxFallbacks + 1) {
      chain = chain.slice(0, prefs.maxFallbacks + 1);
    }
    out[taskType] = { ...route, chain };
  }
  return out;
}

function applyProviderEnablement(gateway: AIGateway, prefs: GatewayPreferences): void {
  for (const p of gateway.registry.list()) {
    const desiredEnabled = !prefs.providersDisabled.includes(p.adapter.descriptor.id);
    if (p.enabled !== desiredEnabled) {
      gateway.registry.setEnabled(p.adapter.descriptor.id, desiredEnabled);
    }
  }
}

function build(state: GatewayWiringState): void {
  const prefs = getGatewayPreferences();
  state.problem = null;
  state.gateway = null;
  state.mode = resolveMode();

  try {
    if (state.mode === 'frontend_only') {
      // Real gateway engine + mock provider. Routing is derived from SEPYANT's
      // production-style chains so the fallback topology matches the real one.
      const productionDraft = buildTaskRouting({
        text: TEXT_CHAIN,
        fast: FAST_CHAIN,
        vision: VISION_CHAIN,
      });
      state.gateway = createFrontendOnlyGateway({
        routing: applyPreferences(productionDraft, prefs),
        models: MOCK_MODEL_SPECS,
        mockProviderId: 'mock',
        logger: createConsoleLogger('warn'),
        usageTracker: state.tracker,
        rateLimit: RATE_LIMIT,
      });
      applyProviderEnablement(state.gateway, prefs);
    } else {
      const env = loadGatewayConfigFromEnv();
      for (const warning of env.warnings) console.warn(`[ai-gateway] ${warning}`);
      if (env.providers.length === 0) {
        state.problem =
          'AI_GATEWAY_MODE=production but no provider is configured. Set GATEWAY_OPENAI_COMPATIBLE_* (or ANTHROPIC_*) env vars — see ai-gateway/.env.example.';
      } else {
        state.gateway = AIGateway.create({
          mode: 'production',
          routing: env.routing,
          providers: env.providers,
          usageTracker: state.tracker,
          logger: createConsoleLogger('warn'),
          rateLimit: RATE_LIMIT,
        });
        applyProviderEnablement(state.gateway, prefs);
      }
    }
  } catch (err) {
    state.problem = err instanceof Error ? err.message : 'Gateway failed to start (unknown error).';
  }
  state.builtAtVersion = state.prefsVersion;
}

function state(): GatewayWiringState {
  if (!globalRef.__sepyantGatewayWiring) {
    globalRef.__sepyantGatewayWiring = {
      prefsVersion: 0,
      builtAtVersion: -1,
      mode: resolveMode(),
      gateway: null,
      problem: null,
      tracker: new RingBufferUsageTracker(1000),
    };
  }
  const s = globalRef.__sepyantGatewayWiring;
  if (s.builtAtVersion !== s.prefsVersion) build(s);
  return s;
}

// ---------------------------------------------------------------------------
// Public API for the /api/gateway/* routes
// ---------------------------------------------------------------------------

export function getDashboardSnapshot(): {
  mode: GatewayMode;
  mock: boolean;
  problem: string | null;
  status: GatewayStatusReport | null;
  config: GatewayConfigReport | null;
  options: GatewayOptionsSnapshot;
  usage: UsageSummary | null;
  entries: UsageEntry[];
  totalEntries: number;
  prefs: GatewayPreferences;
  editable: boolean;
} {
  const s = state();
  const options: GatewayOptionsSnapshot = s.gateway
    ? {
        maxPromptChars: s.gateway.limits.maxPromptChars,
        maxSystemPromptChars: s.gateway.limits.maxSystemPromptChars,
        maxImageBase64Chars: s.gateway.limits.maxImageBase64Chars,
        rateLimitPerMinute: RATE_LIMIT.refillPerMinute,
        rateLimitBurst: RATE_LIMIT.burst,
      }
    : {
        maxPromptChars: 0,
        maxSystemPromptChars: 0,
        maxImageBase64Chars: 0,
        rateLimitPerMinute: RATE_LIMIT.refillPerMinute,
        rateLimitBurst: RATE_LIMIT.burst,
      };

  return {
    mode: s.mode,
    mock: s.mode === 'frontend_only',
    problem: s.problem,
    status: s.gateway ? s.gateway.status() : null,
    config: s.gateway ? s.gateway.configReport() : null,
    options,
    // The gateway was constructed with OUR tracker instance, so the tracker is
    // always the authoritative (and synchronous) source for usage aggregates.
    usage: s.tracker.summary(),
    entries: s.tracker.list(),
    totalEntries: s.tracker.total(),
    prefs: getGatewayPreferences(),
    editable: s.mode === 'frontend_only' && !!s.gateway,
  };
}

/** Update routing prefs. Frontend-only rebuilds the singleton; production is config-as-code. */
export function updateGatewayPreferences(patch: Parameters<typeof setGatewayPreferences>[0]): {
  prefs: GatewayPreferences;
  editable: boolean;
  message?: string;
} {
  const s = state();
  if (s.mode !== 'frontend_only') {
    return {
      prefs: getGatewayPreferences(),
      editable: false,
      message: 'Routing preferences are config-as-code in production mode (AI_GATEWAY_MODE=production). Edit the gateway configuration instead.',
    };
  }
  setGatewayPreferences(patch);
  s.prefsVersion += 1; // triggers rebuild on next access
  return { prefs: getGatewayPreferences(), editable: true };
}

/** Provider enable/disable — applied via the gateway's own registry API. */
export function applyProviderEnabledMap(
  providerEnabled: Record<string, boolean>
): { prefs: GatewayPreferences; applied: string[]; message?: string } {
  const s = state();
  if (!s.gateway) return { prefs: getGatewayPreferences(), applied: [], message: s.problem ?? 'Gateway unavailable.' };
  const prefs = getGatewayPreferences();
  const disabled = new Set(prefs.providersDisabled);
  const applied: string[] = [];
  for (const [providerId, enabled] of Object.entries(providerEnabled)) {
    if (!s.gateway.registry.get(providerId)) continue;
    s.gateway.registry.setEnabled(providerId, enabled);
    if (enabled) disabled.delete(providerId);
    else disabled.add(providerId);
    applied.push(providerId);
  }
  setGatewayPreferences({ providersDisabled: [...disabled] });
  return { prefs: getGatewayPreferences(), applied };
}

// ---------------------------------------------------------------------------
// Demo traffic (frontend-only only) — REAL gateway requests through the mock
// provider with scripted fail-first behaviors, so Logs/Analytics/health show
// genuine engine activity (fallbacks, cooldown skips, retries). Every record
// is mock-labeled by the gateway itself. No Supabase, no real providers.
// ---------------------------------------------------------------------------

const DEMO_TASKS: AiTaskType[] = [
  'copilot_chat',
  'quick_edit',
  'summarization',
  'test_plan_generation',
];

const DEMO_PROMPTS: Record<AiTaskType, string> = {
  copilot_chat: '[demo traffic] In two sentences: why should a QA suite include negative test cases?',
  quick_edit: '[demo traffic] Rewrite concisely: "The test execution was completed by the team in a quick manner."',
  summarization: '[demo traffic] Summarize in one line: Regression suites are re-run after every deployment to catch regressions early.',
  test_plan_generation: '[demo traffic] Outline a two-scenario test plan for a login form.',
  screenshot_analysis: '[demo traffic] Describe the attached screenshot.',
  application_understanding: '[demo traffic] Summarize what this application screen does.',
  defect_analysis: '[demo traffic] Classify the likely severity of a failed login on production.',
  test_case_generation: '[demo traffic] Draft one test case for password reset.',
};

export async function runDemoTraffic(count = 6): Promise<{
  generated: number;
  results: DemoRequestOutcome[];
  message?: string;
}> {
  const s = state();
  if (s.mode !== 'frontend_only' || !s.gateway) {
    return {
      generated: 0,
      results: [],
      message: 'Demo traffic is only available in frontend-only mode with a running gateway.',
    };
  }
  const clamped = Math.max(1, Math.min(12, Math.floor(count) || 6));
  const results: DemoRequestOutcome[] = [];

  for (let i = 0; i < clamped; i += 1) {
    const taskType = DEMO_TASKS[i % DEMO_TASKS.length];
    try {
      const res = await s.gateway.generateText(
        { taskType, prompt: DEMO_PROMPTS[taskType] },
        { identity: { id: 'dev-local', role: 'member', label: 'Gateway dashboard demo' } }
      );
      results.push({
        requestId: res.requestId,
        taskType,
        outcome: 'success',
        providerId: res.providerId,
        model: res.model,
        fallbackUsed: res.fallbackUsed,
        degraded: res.degraded,
        attempts: res.attempts.length,
        tokensUsed: res.tokensUsed,
        latencyMs: res.latencyMs,
      });
    } catch {
      // The engine already recorded every failed attempt in the tracker.
      results.push({
        requestId: 'unavailable',
        taskType,
        outcome: 'error',
        providerId: null,
        model: null,
        fallbackUsed: false,
        degraded: false,
        attempts: 0,
        tokensUsed: 0,
        latencyMs: 0,
      });
    }
  }

  return { generated: results.length, results };
}
