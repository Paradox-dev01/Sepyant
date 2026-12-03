// ============================================================================
// Task routing — the centralized routing table + builders
// ============================================================================
// ALL task→model routing lives here (or in the config a host application
// passes to createGateway). Nothing else in the module decides which model
// serves which task. Two builders are provided:
//
//  buildTaskRouting()      — production-style chains from explicit targets.
//  deriveFrontendOnlyRouting() — same topology, every providerId swapped to
//                            the mock provider, preserving order and model
//                            ids so demos exercise the SAME fallback paths.
// ============================================================================

import { GatewayConfigError } from './errors';
import { AI_TASK_TYPES } from './types';
import type {
  AiTaskType,
  Capability,
  ModelId,
  TaskRoute,
  TaskRoutingConfig,
  TaskTarget,
} from './types';

export interface BuildTaskRoutingInput {
  /** Ordered text-capable chain, used by all non-vision tasks. */
  text: TaskTarget[];
  /** Ordered vision-capable chain, used by screenshot_analysis / application_understanding. */
  vision: TaskTarget[];
  /** Optional lighter chain for quick_edit / summarization (falls back to `text`). */
  fast?: TaskTarget[];
  /** Per-task policy overrides (tokens/timeout). Optional. */
  limits?: Partial<Record<AiTaskType, { maxOutputTokens?: number; timeoutMs?: number }>>;
}

const RETRY = {
  maxSameTargetRetries: 1,
  maxTotalAttempts: 6,
  backoffBaseMs: 500,
  backoffCapMs: 8_000,
  allowFallbackOnAmbiguousTimeout: false,
} as const;

const VISION_TASKS: AiTaskType[] = ['screenshot_analysis', 'application_understanding'];
const FAST_TASKS: AiTaskType[] = ['quick_edit', 'summarization'];

export function buildTaskRouting(input: BuildTaskRoutingInput): TaskRoutingConfig {
  assertChain(input.text, 'text');
  assertChain(input.vision, 'vision');
  const fast = input.fast ?? input.text;

  const routing = {} as TaskRoutingConfig;
  for (const taskType of AI_TASK_TYPES) {
    const isVision = VISION_TASKS.includes(taskType);
    const isFast = FAST_TASKS.includes(taskType);
    const chain = isVision ? input.vision : isFast ? fast : input.text;
    const limits = input.limits?.[taskType];
    routing[taskType] = {
      taskType,
      chain: chain.map((t) => ({ providerId: t.providerId, model: t.model })),
      requiredCapabilities: isVision ? ['text', 'image_understanding'] : ['text'],
      maxOutputTokens: limits?.maxOutputTokens ?? (taskType === 'copilot_chat' ? 2000 : isFast ? 1500 : 8000),
      timeoutMs: limits?.timeoutMs ?? (isFast || taskType === 'copilot_chat' ? 30_000 : 120_000),
      temperature: taskType === 'test_plan_generation' || taskType === 'test_case_generation' ? 0.2 : undefined,
      retry: { ...RETRY },
    };
  }
  return routing;
}

export interface FrontendOnlyRouting {
  routing: TaskRoutingConfig;
  /** Every model referenced by the derived chains, with its required capabilities. */
  requiredModels: Map<ModelId, Capability[]>;
}

/**
 * Same chain topology and retry policy as production, but every target points
 * at the mock provider. This is how frontend-only mode demonstrates REAL
 * fallback behavior (simulated failures) with ZERO provider configuration.
 */
export function deriveFrontendOnlyRouting(
  production: TaskRoutingConfig,
  mockProviderId: string
): FrontendOnlyRouting {
  const requiredModels = new Map<ModelId, Capability[]>();
  const routing = {} as TaskRoutingConfig;

  const addModel = (model: ModelId, caps: Capability[]): void => {
    const existing = requiredModels.get(model);
    if (existing) {
      for (const c of caps) if (!existing.includes(c)) existing.push(c);
    } else {
      requiredModels.set(model, [...caps]);
    }
  };

  for (const taskType of AI_TASK_TYPES) {
    const source = production[taskType];
    if (!source) throw new GatewayConfigError(`Production routing is missing task "${taskType}".`);
    routing[taskType] = {
      ...source,
      chain: source.chain.map((t) => ({ providerId: mockProviderId, model: t.model })),
    };
    // The mock provider must declare every model referenced anywhere in the
    // chain (fallback targets included), with the union of the capabilities
    // each referencing task requires (streaming handled separately).
    const caps = source.requiredCapabilities.filter((c) => c !== 'streaming');
    for (const target of source.chain) addModel(target.model, caps);
  }
  return { routing, requiredModels };
}

function assertChain(chain: TaskTarget[], name: string): void {
  if (chain.length === 0) {
    throw new GatewayConfigError(`buildTaskRouting: "${name}" chain must contain at least one target.`);
  }
  for (const t of chain) {
    if (!t.providerId || !t.model) {
      throw new GatewayConfigError(`buildTaskRouting: "${name}" chain contains an incomplete target.`);
    }
  }
}

export interface RouteDraftInput {
  taskType: AiTaskType;
  chain: TaskTarget[];
  requiredCapabilities?: Capability[];
  maxOutputTokens?: number;
  timeoutMs?: number;
  temperature?: number;
  retry?: Partial<TaskRoute['retry']>;
}

/** Escape hatch for fully custom single-task routes. */
export function buildRoute(input: RouteDraftInput): TaskRoute {
  return {
    taskType: input.taskType,
    chain: input.chain,
    requiredCapabilities: input.requiredCapabilities ?? ['text'],
    maxOutputTokens: input.maxOutputTokens ?? 4000,
    timeoutMs: input.timeoutMs ?? 60_000,
    temperature: input.temperature,
    retry: {
      maxSameTargetRetries: input.retry?.maxSameTargetRetries ?? RETRY.maxSameTargetRetries,
      maxTotalAttempts: input.retry?.maxTotalAttempts ?? RETRY.maxTotalAttempts,
      backoffBaseMs: input.retry?.backoffBaseMs ?? RETRY.backoffBaseMs,
      backoffCapMs: input.retry?.backoffCapMs ?? RETRY.backoffCapMs,
      allowFallbackOnAmbiguousTimeout:
        input.retry?.allowFallbackOnAmbiguousTimeout ?? RETRY.allowFallbackOnAmbiguousTimeout,
    },
  };
}
