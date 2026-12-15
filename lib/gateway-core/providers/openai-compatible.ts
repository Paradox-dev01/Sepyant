// ============================================================================
// OpenAI-compatible provider adapter (generic)
// ============================================================================
// Covers OpenAI, OpenRouter, Azure-style gateways, Ollama, vLLM, LiteLLM…
// Endpoints and model IDs are CONFIGURATION, never invented here — verify
// them against your provider's current documentation before enabling.
// ============================================================================

import { AdapterConfigError, fetchWithTimeout, httpFailureFromResponse, normalizeUsage, openAiStyleContent, requireApiKey, requireBaseUrl, safeErrorBody } from './base';
import type { ProviderAdapter, ProviderDescriptor, ProviderModelDescriptor, ProviderRequest, ProviderResponse, ProviderStreamChunk, GatewayRequestContext } from '../core/types';

export interface OpenAICompatibleConfig {
  id: string;
  label: string;
  /** e.g. "https://openrouter.ai/api/v1" — VERIFY against provider docs. */
  baseUrl: string;
  apiKey: string;
  models: ProviderModelDescriptor[];
  /** Include `response_format: { type: 'json_object' }` for jsonMode calls. */
  supportsJsonMode?: boolean;
  /** Some aggregators require attribution headers (OpenRouter: HTTP-Referer/X-Title). */
  attributionHeaders?: Record<string, string>;
}

export function createOpenAICompatibleProvider(config: OpenAICompatibleConfig): ProviderAdapter {
  const apiKey = requireApiKey(config.id, config.apiKey);
  const baseUrl = requireBaseUrl(config.id, config.baseUrl);
  if (!config.models || config.models.length === 0) {
    throw new AdapterConfigError(`Provider "${config.id}" must declare at least one model.`);
  }
  const descriptor: ProviderDescriptor = {
    id: config.id,
    kind: 'real',
    label: config.label,
    capabilities: unionCapabilities(config.models),
    models: config.models,
    configured: true,
  };

  const buildHeaders = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    ...(config.attributionHeaders ?? {}),
  });

  const buildBody = (req: ProviderRequest, stream: boolean): Record<string, unknown> => {
    const messages: unknown[] = [];
    if (req.systemPrompt) {
      messages.push({ role: 'system', content: req.systemPrompt });
    }
    messages.push({ role: 'user', content: openAiStyleContent(req.prompt, req.image) });

    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxOutputTokens,
      messages,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.jsonMode && config.supportsJsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(stream ? { stream: true } : {}),
    };
    return body;
  };

  return {
    descriptor,

    async generate(req: ProviderRequest, _ctx: GatewayRequestContext): Promise<ProviderResponse> {
      const response = await fetchWithTimeout(
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify(buildBody(req, false)),
        },
        req.timeoutMs
      );

      if (!response.ok) {
        throw await httpFailureFromResponse({
          providerId: config.id,
          model: req.model,
          response,
          bodyText: await safeErrorBody(response),
        });
      }

      const data: unknown = await response.json();
      const text = extractChoiceText(data);
      const usage = extractUsage(data);
      return { text, usage };
    },

    async *stream(req: ProviderRequest, _ctx: GatewayRequestContext): AsyncGenerator<ProviderStreamChunk, void, unknown> {
      const response = await fetchWithTimeout(
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: { ...buildHeaders(), Accept: 'text/event-stream' },
          body: JSON.stringify(buildBody(req, true)),
        },
        req.timeoutMs
      );

      if (!response.ok) {
        throw await httpFailureFromResponse({
          providerId: config.id,
          model: req.model,
          response,
          bodyText: await safeErrorBody(response),
        });
      }
      if (!response.body) {
        throw new Error(`${config.id} returned no stream body`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';
          for (const event of events) {
            const delta = extractSseDelta(event);
            if (delta) yield { delta };
          }
        }
        const tail = extractSseDelta(buffer);
        if (tail) yield { delta: tail };
      } finally {
        reader.releaseLock();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Response extraction (defensive — upstream shapes vary slightly)
// ---------------------------------------------------------------------------

function extractChoiceText(data: unknown): string {
  const choices = (data as { choices?: unknown[] } | null)?.choices;
  if (!Array.isArray(choices)) return '';
  const first = choices[0] as { message?: { content?: unknown } } | undefined;
  const content = first?.message?.content;
  return typeof content === 'string' ? content : '';
}

function extractUsage(data: unknown): ReturnType<typeof normalizeUsage> {
  const usage = (data as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } } | null)?.usage;
  return normalizeUsage(usage?.prompt_tokens, usage?.completion_tokens);
}

function extractSseDelta(event: string): string | null {
  for (const line of event.split('\n')) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const json = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: unknown } }> };
      const delta = json.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) return delta;
    } catch {
      // Partial/keepalive frames are ignored.
    }
  }
  return null;
}

function unionCapabilities(models: ProviderModelDescriptor[]): ProviderDescriptor['capabilities'] {
  const set = new Set(models.flatMap((m) => m.capabilities));
  return [...set];
}
