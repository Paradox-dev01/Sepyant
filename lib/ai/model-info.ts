// Single source of truth for Sepyant's own QLoRA AI setup (no external API keys required).
export const CURRENT_AI_SETUP = {
  provider: 'sepyant',
  providerLabel: 'Sepyant Own QLoRA LLM (No API Key)',
  model: 'Qwen2.5-7B-Instruct + sepyant-sqa-lora',
  statusNote:
    'Configured in lib/ai/orchestrator.ts. Set SEPYANT_MODEL_URL in .env.local or Vercel Environment Variables to your Colab T4 server URL (https://*.trycloudflare.com). When unset, a built-in deterministic SQA fallback runs automatically.',
} as const;
