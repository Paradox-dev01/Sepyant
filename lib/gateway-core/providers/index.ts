// ============================================================================
// Provider adapters barrel
// ============================================================================

export { AdapterConfigError, fetchWithTimeout, httpFailureFromResponse, normalizeUsage, openAiStyleContent, requireApiKey, requireBaseUrl, safeErrorBody } from './base';
export { redactSecrets, registerSecretValue } from '../core/errors';
export { createOpenAICompatibleProvider } from './openai-compatible';
export type { OpenAICompatibleConfig } from './openai-compatible';
export { createAnthropicProvider } from './anthropic';
export type { AnthropicConfig } from './anthropic';
export { createMockProvider } from './mock';
export type { MockFailureKind, MockModelBehavior, MockProviderConfig } from './mock';
