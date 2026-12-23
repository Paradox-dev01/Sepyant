# Sepyant — AI-Powered QA IDE (Custom Sepyant QLoRA Model)

AI-powered test plan, scenario, and test case generation from requirements, integrated with **Sepyant's own custom fine-tuned QLoRA LLM** (`Qwen2.5-7B-Instruct + sepyant-sqa-lora`) — **no OpenRouter, OpenAI, Anthropic, or other paid external API keys are required.**

## 1. AI Model Setup (No External API Keys Needed)

`OPENROUTER_API_KEY`, `AIRFORCE_API_KEY`, `ANTHROPIC_API_KEY`, and `OPENAI_API_KEY` are **no longer required** and are disabled in `lib/ai/orchestrator.ts`. All AI requests route through `lib/ai/providers/sepyant.ts`:

- **Live Custom QLoRA GPU Model (Colab / Self-Hosted):**
  1. Open `AI_SQA_Development.ipynb` in Google Colab (**Runtime → Change runtime type → T4 GPU**).
  2. Run **Cells 31–35** to train/load `Qwen/Qwen2.5-7B-Instruct + sepyant-sqa-lora` and start the model server (`port 8000`).
  3. Cell 35 automatically opens a free Cloudflare Quick Tunnel (`https://*.trycloudflare.com`).
  4. Set `SEPYANT_MODEL_URL=https://your-tunnel-url.trycloudflare.com` in **Vercel → Project Settings → Environment Variables** (or in `.env.local` locally).
- **Zero-Config Built-in SQA Fallback:**
  - If `SEPYANT_MODEL_URL` is left unset (e.g., during initial Vercel testing when Colab is offline), `lib/ai/providers/sepyant.ts` automatically runs a built-in deterministic SQA generator so test plan generation, test cases, and Copilot chat still work without errors or API keys.

## 2. Environment Variables (`.env.local` / Vercel)

```bash
npm install
cp .env.example .env.local
```

- `SEPYANT_MODEL_URL` — Optional URL of your running Colab Cell 35 model server (`https://*.trycloudflare.com`). Leave empty to use the built-in SQA fallback.
- `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Public Supabase project keys.
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase `service_role` key (**never commit or expose client-side**).
- `NEXT_PUBLIC_DEV_BYPASS_AUTH` — Set to `1` only for local dev without Supabase; keep `0` (or unset) in Vercel production.

## 3. Database Migration (Supabase)

1. Open Supabase Dashboard → **SQL Editor → New query**.
2. Paste and run `supabase/migrations/0001_init.sql`.
3. Confirm tables exist: `projects`, `requirements`, `test_plans`, `test_scenarios`, `test_cases`, `ai_conversations`, `ai_usage_log`.

## 4. Run Locally & Deploy to Vercel

```bash
npm run dev
```

Open `http://localhost:3000`. To deploy to **Vercel**, import `Paradox-dev01/Sepyant`, select branch **`Rifah`**, add your Supabase + optional `SEPYANT_MODEL_URL` environment variables, and click **Deploy**.

## 5. Project Structure

```text
app/
  login/, signup/             — auth pages (email/password + Google OAuth)
  auth/callback/              — OAuth redirect handler
  projects/                   — project list + create
  projects/[id]/              — 3-pane QA IDE workspace (sidebar, IDE, AI copilot)
  api/ai/generate-test-plan/  — structured TestPlanGenerationSchema endpoint
  api/ai/copilot-chat/        — AI copilot chat endpoint
lib/
  supabase/                   — browser & server Supabase clients
  ai/
    orchestrator.ts           — shared AI orchestrator (generateStructured + generateText)
    model-info.ts             — active Sepyant QLoRA model metadata
    providers/sepyant.ts      — custom Sepyant QLoRA server provider + built-in SQA fallback
    prompts.ts                — prompt templates
    schemas.ts                — Zod schemas for validated structured output
```
