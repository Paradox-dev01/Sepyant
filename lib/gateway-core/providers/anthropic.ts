// ============================================================================
// Anthropic provider adapter — PLACEHOLDER-GRADED, disabled until configured
// ============================================================================
// Endpoint shape follows Anthropic's public Messages API as commonly
// documented. VERIFY every constant below (URL, version header, model IDs)
// against Anthropic's CURRENT documentation before enabling in production.
// No model IDs are invented here: models must be supplied via configuration.
// ============================================================================

import { AdapterConfigError, fetchWithTimeout, httpFailureFromResponse, normalizeUsage, requireApiKey, requireBaseUrl, safeErrorBody, truncate } from './base';
import { redactSecrets } from '../core/errors';
import type { ProviderAdapter, ProviderDescriptor, ProviderModelDescriptor, ProviderRequest, ProviderResponse, ProviderStreamChunk, GatewayRequestContext } from '../core/types';

export interface AnthropicConfig {
  id: string;
  label: string;
  apiKey: string;
  /** Default "https://api.anthropic.com/v1" — VERIFY against current docs. */
  baseUrl?: string;
  /** VERIFY current version header value against Anthropic docs. */
  version?: string;
  models: ProviderModelDescriptor[];
}

const DEFAULT_BASE_URL = 'https://api.anthropic.com/v1'; // VERIFY against current docs
const DEFAULT_VERSION = '2023-06-01'; // VERIFY against current docs

export function createAnthropicProvider(config: AnthropicConfig): ProviderAdapter {
  const apiKey = requireApiKey(config.id, config.apiKey);
  const baseUrl = requireBaseUrl(config.id, config.baseUrl ?? DEFAULT_BASE_URL);
  const version = config.version ?? DEFAULT_VERSION;
  if (!config.models || config.models.length === 0) {
    throw new AdapterConfigError(`Provider "${config.id}" must declare at least one model.`);
  }

  const descriptor: ProviderDescriptor = {
    id: config.id,
    kind: 'real',
    label: config.label,
    capabilities: [...new Set(config.models.flatMap((m) => m.capabilities))],
    models: config.models,
    configured: true,
  };

  const buildBody = (req: ProviderRequest, stream: boolean): Record<string, unknown> => {
    const content: unknown = req.image
      ? [
          { type: 'text', text: req.prompt },
          { type: 'image', source: { type: 'base64', media_type: req.image.mediaType, data: req.image.base64 } },
        ]
      : req.prompt;

    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxOutputTokens,
      messages: [{ role: 'user', content }],
      ...(req.systemPrompt ? { system: req.systemPrompt } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(stream ? { stream: true } : {}),
    };
    return body;
  };

  return {
    descriptor,

    async generate(req: ProviderRequest, _ctx: GatewayRequestContext): Promise<ProviderResponse> {
      const response = await fetchWithTimeout(
        `${baseUrl}/messages`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': version,
          },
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
      const blocks = (data as { content?: Array<{ type?: string; text?: unknown }> } | null)?.content ?? [];
      const text = blocks
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('');
      const usageRaw = (data as { usage?: { input_tokens?: unknown; output_tokens?: unknown } } | null)?.usage;
      return { text, usage: normalizeUsage(usageRaw?.input_tokens, usageRaw?.output_tokens) };
    },

    async *stream(req: ProviderRequest, _ctx: GatewayRequestContext): AsyncGenerator<ProviderStreamChunk, void, unknown> {
      const response = await fetchWithTimeout(
        `${baseUrl}/messages`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': version,
            Accept: 'text/event-stream',
          },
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
      if (!response.body) throw new Error(`${config.id} returned no stream body`);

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
            const delta = extractAnthropicDelta(event);
            if (delta) yield { delta };
          }
        }
        const tail = extractAnthropicDelta(buffer);
        if (tail) yield { delta: tail };
      } finally {
        reader.releaseLock();
      }
    },
  };
}

function extractAnthropicDelta(event: string): string | null {
  for (const line of event.split('\n')) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const json = JSON.parse(payload) as {
        type?: string;
        delta?: { type?: string; text?: unknown };
      };
      if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && typeof json.delta.text === 'string') {
        return json.delta.text;
      }
    } catch {
      // Ignore partial frames.
    }
  }
  return null;
}
