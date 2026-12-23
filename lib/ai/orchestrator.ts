import { z } from 'zod';
import { sepyantProvider } from './providers/sepyant';
import { CURRENT_AI_SETUP } from './model-info';
import type { AIProvider } from './providers/types';

// ===== Provider registry =====
// Routes directly to your own QLoRA fine-tuned Sepyant model (via SEPYANT_MODEL_URL)
// with zero external paid API keys required.
const PROVIDERS: Record<string, AIProvider> = {
  sepyant: sepyantProvider,
};

// ===== Task -> provider/model routing table =====
const MODEL_ROUTING = {
  test_plan_generation: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  test_case_generation: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  screenshot_analysis: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  application_understanding: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  copilot_chat: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  defect_analysis: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  quick_edit: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
  summarization: { provider: 'sepyant', model: CURRENT_AI_SETUP.model },
} as const;

type TaskType = keyof typeof MODEL_ROUTING;

interface BaseParams {
  taskType: TaskType;
  prompt: string;
  maxTokens?: number;
  imageBase64?: string;
  imageMediaType?: string;
  overrideProvider?: { provider: keyof typeof PROVIDERS; model: string };
}

interface GenerateStructuredParams<T> extends BaseParams {
  schema: z.ZodSchema<T>;
}

interface GenerateResult<T> {
  data: T;
  provider: string;
  modelUsed: string;
  tokensUsed: number;
}

interface GenerateTextResult {
  text: string;
  provider: string;
  modelUsed: string;
  tokensUsed: number;
}

function resolveRouting(taskType: TaskType, overrideProvider?: BaseParams['overrideProvider']) {
  const routing = overrideProvider || MODEL_ROUTING[taskType];
  const provider = PROVIDERS[routing.provider];
  if (!provider) {
    throw new Error(`Unknown or disabled AI provider: "${routing.provider}".`);
  }
  return { provider, providerName: routing.provider, model: routing.model };
}

/**
 * For generation tasks that must return validated structured JSON
 * (test plans, test cases, defect drafts, etc).
 */
export async function generateStructured<T>({
  taskType,
  prompt,
  schema,
  maxTokens = 8000,
  imageBase64,
  imageMediaType,
  overrideProvider,
}: GenerateStructuredParams<T>): Promise<GenerateResult<T>> {
  const { provider, providerName, model } = resolveRouting(taskType, overrideProvider);
  return callWithValidation(provider, providerName, model, prompt, schema, maxTokens, {
    imageBase64,
    imageMediaType,
  });
}

/**
 * For plain conversational replies (AI Copilot chat) - no schema, just text back.
 */
export async function generateText({
  taskType,
  prompt,
  maxTokens = 2000,
  imageBase64,
  imageMediaType,
  overrideProvider,
}: BaseParams): Promise<GenerateTextResult> {
  const { provider, providerName, model } = resolveRouting(taskType, overrideProvider);
  const response = await provider.call({ model, prompt, maxTokens, imageBase64, imageMediaType });
  return {
    text: response.text,
    provider: providerName,
    modelUsed: model,
    tokensUsed: response.tokensUsed,
  };
}

async function callWithValidation<T>(
  provider: AIProvider,
  providerName: string,
  model: string,
  prompt: string,
  schema: z.ZodSchema<T>,
  maxTokens: number,
  imageParams: { imageBase64?: string; imageMediaType?: string },
  attempt = 1
): Promise<GenerateResult<T>> {
  const response = await provider.call({
    model,
    prompt,
    maxTokens,
    imageBase64: imageParams.imageBase64,
    imageMediaType: imageParams.imageMediaType,
  });

  const cleaned = response.text.replace(/```json|```/g, '').trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    if (attempt < 2) {
      const retryPrompt = `${prompt}\n\nYour previous response was not valid JSON. Output ONLY valid JSON, no markdown fences, no extra text.`;
      return callWithValidation(provider, providerName, model, retryPrompt, schema, maxTokens, imageParams, attempt + 1);
    }
    throw new Error('AI returned invalid JSON after retry. Please try again.');
  }

  const validation = schema.safeParse(parsed);
  if (!validation.success) {
    if (attempt < 2) {
      const retryPrompt = `${prompt}\n\nYour previous response did not match the required schema. Validation errors: ${JSON.stringify(
        validation.error.issues
      )}\nOutput ONLY valid JSON matching the exact schema.`;
      return callWithValidation(provider, providerName, model, retryPrompt, schema, maxTokens, imageParams, attempt + 1);
    }
    throw new Error('AI output failed schema validation after retry. Please try again.');
  }

  return {
    data: validation.data,
    provider: providerName,
    modelUsed: model,
    tokensUsed: response.tokensUsed,
  };
}
