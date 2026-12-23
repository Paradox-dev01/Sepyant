# Sepyant — Production AI-Powered QA IDE (Frontend + Custom QLoRA AI Engine)

Full-stack AI QA platform combining the **Next.js 14 QA IDE frontend** with **Sepyant's own fine-tuned QLoRA LLM** (`Qwen2.5-7B-Instruct + sepyant-sqa-lora`) and complete Python SQA backend (`ai-engine/`).

**No OpenRouter, OpenAI, Anthropic, or other paid external API keys are required.**

## 1. Repository Architecture

```text
app/                         — Next.js 14 App Router pages & API routes (Vercel-ready)
components/                  — 3-pane QA IDE workspace UI
lib/ai/                      — AI orchestrator & custom Sepyant provider (providers/sepyant.ts)
vercel.json                  — Production Vercel function timeout config (60s for /api/ai/*)
ai-engine/                   — Complete Python QLoRA training, evaluation & SQA backend
  AI_SQA_Development.ipynb   — Google Colab T4 notebook (core modules + QLoRA + tunnel server)
  backend/                   — Multi-module SQA engine + Gunicorn WSGI entrypoint (wsgi.py)
  Dockerfile                 — Production Docker + Gunicorn server (port 8000)
  tests/                     — Automated pytest verification suite
```

## 2. Production Deployment (Vercel + GPU AI Server)

### Frontend (Vercel)
1. Import `Paradox-dev01/Sepyant` in **Vercel** and select branch **`Rifah`**.
2. Set Environment Variables in Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SEPYANT_MODEL_URL` — URL of your live GPU model server (e.g. `https://xxxx.trycloudflare.com` from Colab Cell 35, or your Docker/Gunicorn GPU host).
3. Click **Deploy**.
   - **Automatic Resilience:** If `SEPYANT_MODEL_URL` is unset or an ephemeral Colab tunnel expires, `lib/ai/providers/sepyant.ts` automatically falls back to its built-in deterministic SQA generator instead of crashing (set `SEPYANT_STRICT_MODEL=1` to disable fallback).

### Custom AI Model Server (Colab T4 or Docker/Gunicorn)
- **Option A — Google Colab (Free T4 GPU):**
  Open `ai-engine/AI_SQA_Development.ipynb` in Colab (**Runtime → T4 GPU**) and run **Cells 31–35** to train `sepyant-sqa-lora`, evaluate validation schema pass rate, and start the public `https://*.trycloudflare.com` endpoint.
- **Option B — Production Docker / Gunicorn (Railway, Render, RunPod, VPS):**
  ```bash
  cd ai-engine
  docker build -t sepyant-ai-engine .
  docker run -p 8000:8000 sepyant-ai-engine
  ```

## 3. Local Development & Testing

```bash
# Frontend
npm install
cp .env.example .env.local
npm run dev
```

```powershell
# Python AI Engine tests
cd ai-engine
python -m pytest -v
```
