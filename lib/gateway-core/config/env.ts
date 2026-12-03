// ============================================================================
// Environment-based gateway configuration loader
// ============================================================================
// Convenience ONLY — hosts can equally build GatewayConfig programmatically
// (see examples/provider-config.example.ts). Real providers are constructed
// ONLY when their full configuration is present; otherwise they are skipped
// (stay disabled) with a warning. No model IDs or endpoints are invented.
// ============================================================================

import { z } from 'zod';
import { createConsoleLogger } from '../core/context';
import { buildTaskRouting, deriveFrontendOnlyRouting } from '../core/tasks';
import { createAnthropicProvider } from '../providers/anthropic';
import { createMockProvider } from '../providers/mock';
import { createOpenAICompatibleProvider } from '../providers/openai-compatible';
import { AI_TASK_TYPES } from '../core/types';
import type {
  Capability,
  GatewayLogger,
  GatewayMode,
  LogLevel,
  ProviderModelDescriptor,
  TaskRoutingConfig,
} from '../core/types';
import type { GatewayConfig, ProviderSetup } from '../core/gateway';

const optionalInt = z
  .preprocess((v) => (v === '' || v === undefined || v === null ? undefined : Number(v)), z.number().int().positive().optional());

const envSchema = z.object({
  AI_GATEWAY_MODE: z.enum(['frontend_only', 'production']).default('frontend_only'),

  GATEWAY_MAX_PROMPT_CHARS: optionalInt,
  GATEWAY_MAX_SYSTEM_PROMPT_CHARS: optionalInt,
  GATEWAY_MAX_IMAGE_BASE64_CHARS: optionalInt,
  GATEWAY_RATE_LIMIT_PER_MINUTE: optionalInt,
  GATEWAY_RATE_LIMIT_BURST: optionalInt,
  GATEWAY_LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),

  GATEWAY_OPENAI_COMPATIBLE_BASE_URL: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_API_KEY: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_MODELS: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_VISION_MODELS: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_STREAMING: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_JSON_MODE: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_LABEL: z.string().optional(),
  GATEWAY_OPENAI_COMPATIBLE_ID: z.string().optional(),

  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: z.string().optional(),
  ANTHROPIC_MODELS: z.string().optional(),
  ANTHROPIC_VISION_MODELS: z.string().optional(),
  ANTHROPIC_LABEL: z.string().optional(),

  GATEWAY_TEXT_CHAIN: z.string().optional(),
  GATEWAY_VISION_CHAIN: z.string().optional(),
});

export interface GatewayEnvConfig {
  mode: GatewayMode;
  routing: TaskRoutingConfig;
  providers: ProviderSetup[];
  logger: GatewayLogger;
  gatewayOptions: Pick<GatewayConfig, 'limits' | 'rateLimit'>;
  warnings: string[];
}

function parseChain(value: string | undefined): Array<{ providerId: string; model: string }> | undefined {
  if (!value) return undefined;
  const entries = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [providerId, model] = entry.split(':');
      if (!providerId || !model) return null;
      return { providerId: providerId.trim(), model: model.trim() };
    })
    .filter((v): v is { providerId: string; model: string } => v !== null);
  return entries.length > 0 ? entries : undefined;
}

function modelDescriptors(modelsCsv: string | undefined, visionCsv: string | undefined, streaming: boolean): ProviderModelDescriptor[] {
  const models = (modelsCsv ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const vision = new Set((visionCsv ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  return models.map((id): ProviderModelDescriptor => {
    const capabilities: Capability[] = ['text', 'structured_json'];
    if (vision.has(id)) capabilities.push('image_understanding');
    if (streaming) capabilities.push('streaming');
    return { id, capabilities };
  });
}

/**
 * Build a complete GatewayConfig from environment variables.
 * Throws zod errors on malformed values; skips unconfigured providers with
 * warnings (they remain disabled by design).
 */
export function loadGatewayConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GatewayEnvConfig {
  const parsed = envSchema.parse(env);
  const warnings: string[] = [];
  const logger = createConsoleLogger(parsed.GATEWAY_LOG_LEVEL as LogLevel);
  const mode = parsed.AI_GATEWAY_MODE;

  const providers: ProviderSetup[] = [];

  if (mode === 'production') {
    // --- OpenAI-compatible -------------------------------------------------
    if (parsed.GATEWAY_OPENAI_COMPATIBLE_API_KEY && parsed.GATEWAY_OPENAI_COMPATIBLE_BASE_URL && parsed.GATEWAY_OPENAI_COMPATIBLE_MODELS) {
      const models = modelDescriptors(
        parsed.GATEWAY_OPENAI_COMPATIBLE_MODELS,
        parsed.GATEWAY_OPENAI_COMPATIBLE_VISION_MODELS,
        parsed.GATEWAY_OPENAI_COMPATIBLE_STREAMING === '1'
      );
      providers.push({
        adapter: createOpenAICompatibleProvider({
          id: parsed.GATEWAY_OPENAI_COMPATIBLE_ID ?? 'openai-compatible',
          label: parsed.GATEWAY_OPENAI_COMPATIBLE_LABEL ?? 'OpenAI-compatible endpoint',
          baseUrl: parsed.GATEWAY_OPENAI_COMPATIBLE_BASE_URL,
          apiKey: parsed.GATEWAY_OPENAI_COMPATIBLE_API_KEY,
          models,
          supportsJsonMode: parsed.GATEWAY_OPENAI_COMPATIBLE_JSON_MODE === '1',
        }),
        priority: 10,
      });
    } else {
      warnings.push('GATEWAY_OPENAI_COMPATIBLE_* incomplete — provider stays disabled.');
    }

    // --- Anthropic ----------------------------------------------------------
    if (parsed.ANTHROPIC_API_KEY && parsed.ANTHROPIC_MODELS) {
      const models = modelDescriptors(
        parsed.ANTHROPIC_MODELS,
        parsed.ANTHROPIC_VISION_MODELS,
        false // streaming capability flag intentionally conservative — enable after verification
      );
      providers.push({
        adapter: createAnthropicProvider({
          id: 'anthropic',
          label: parsed.ANTHROPIC_LABEL ?? 'Anthropic',
          apiKey: parsed.ANTHROPIC_API_KEY,
          baseUrl: parsed.ANTHROPIC_BASE_URL,
          models,
        }),
        priority: 20,
      });
    } else {
      warnings.push('ANTHROPIC_* incomplete — provider stays disabled.');
    }

    if (providers.length === 0) {
      warnings.push('PRODUCTION mode has no configured providers — register at least one or the gateway will refuse to start.');
    }
  }

  // --- Routing ---------------------------------------------------------------
  // Chains are "providerId:model" CSVs. In frontend_only mode, if no chains
  // are given we derive demo routing from a standard mock model pool.
  const textChain = parseChain(parsed.GATEWAY_TEXT_CHAIN);
  const visionChain = parseChain(parsed.GATEWAY_VISION_CHAIN);

  let routing: TaskRoutingConfig;
  if (mode === 'production') {
    if (!textChain || !visionChain) {
      throw new Error(
        'PRODUCTION mode requires GATEWAY_TEXT_CHAIN and GATEWAY_VISION_CHAIN (e.g. "provider-a:model-x,provider-b:model-y").'
      );
    }
    routing = buildTaskRouting({ text: textChain, vision: visionChain });
  } else {
    const mockModels = [
      { id: 'mock-fast', capabilities: ['text', 'structured_json', 'streaming'] as Capability[] },
      { id: 'mock-smart', capabilities: ['text', 'structured_json'] as Capability[] },
      { id: 'mock-vision', capabilities: ['text', 'image_understanding'] as Capability[] },
    ];
    const mockId = 'mock';
    const productionDraft = buildTaskRouting({
      text: textChain ?? [
        { providerId: mockId, model: 'mock-fast' },
        { providerId: mockId, model: 'mock-smart' },
      ],
      vision: visionChain ?? [{ providerId: mockId, model: 'mock-vision' }],
    });
    const derived = deriveFrontendOnlyRouting(productionDraft, mockId);
    routing = derived.routing;
    providers.push({
      adapter: createMockProvider({ id: mockId, models: [...derived.requiredModels.entries()].map(([id, capabilities]) => ({ id, capabilities })) }),
      priority: 10,
    });
  }

  return {
    mode,
    routing,
    providers,
    logger,
    gatewayOptions: {
      limits: {
        maxPromptChars: parsed.GATEWAY_MAX_PROMPT_CHARS,
        maxSystemPromptChars: parsed.GATEWAY_MAX_SYSTEM_PROMPT_CHARS,
        maxImageBase64Chars: parsed.GATEWAY_MAX_IMAGE_BASE64_CHARS,
      },
      rateLimit: {
        refillPerMinute: parsed.GATEWAY_RATE_LIMIT_PER_MINUTE,
        burst: parsed.GATEWAY_RATE_LIMIT_BURST,
      },
    },
    warnings,
  };
}

export { AI_TASK_TYPES };
