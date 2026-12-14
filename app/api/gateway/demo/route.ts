// ============================================================================
// POST /api/gateway/demo — generate REAL gateway traffic through the mock
// provider (frontend-only mode only). Exercises retry, backoff, fallback,
// cooldown and health paths of the actual engine; every record it produces is
// mock-labeled by the gateway itself. PRODUCTION MODE: always refused.
// No Supabase involvement in either path.
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDashboardSnapshot, runDemoTraffic } from '@/lib/ai-gateway/server';

export const dynamic = 'force-dynamic';

const demoBodySchema = z.object({
  count: z.number().int().min(1).max(12).optional(),
});

export async function POST(req: NextRequest) {
  const snapshot = getDashboardSnapshot();

  if (snapshot.mode !== 'frontend_only' || !snapshot.mock) {
    return NextResponse.json(
      {
        ok: false,
        mode: snapshot.mode,
        mock: snapshot.mock,
        generated: 0,
        results: [],
        message: 'Demo traffic is refused outside frontend-only mode.',
      },
      { status: 403 }
    );
  }

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const parsed = demoBodySchema.safeParse(body ?? {});
  const count = parsed.success ? parsed.data.count : undefined;

  const result = await runDemoTraffic(count);
  return NextResponse.json({ ok: true, mode: snapshot.mode, mock: true, ...result });
}
