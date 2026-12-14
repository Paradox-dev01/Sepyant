// ============================================================================
// GET  /api/gateway/settings — current dashboard routing preferences
// POST /api/gateway/settings — update preferences (frontend-only only) and/or
//                              toggle provider enablement via the gateway
//                              registry (works in both modes when a gateway
//                              exists; runtime-only, non-persistent).
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDashboardSnapshot, updateGatewayPreferences, applyProviderEnabledMap } from '@/lib/ai-gateway/server';
import { requireProductionUser } from '@/lib/ai-gateway/route-auth';

export const dynamic = 'force-dynamic';

const settingsBodySchema = z.object({
  autoFallback: z.boolean().optional(),
  maxFallbacks: z.number().int().min(0).max(4).optional(),
  preferredProviderId: z.string().max(64).nullable().optional(),
  preferredModel: z.string().max(200).nullable().optional(),
  providerEnabled: z.record(z.string(), z.boolean()).optional(),
});

export async function GET() {
  const snapshot = getDashboardSnapshot();
  if (snapshot.mode === 'production') {
    const auth = await requireProductionUser();
    if (!auth.ok) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
  }
  return NextResponse.json({
    ok: true,
    mode: snapshot.mode,
    mock: snapshot.mock,
    editable: snapshot.editable,
    prefs: snapshot.prefs,
  });
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = settingsBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Invalid settings payload', issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const snapshot = getDashboardSnapshot();
  if (snapshot.mode === 'production') {
    const auth = await requireProductionUser();
    if (!auth.ok) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
  }

  const { providerEnabled, ...prefsPatch } = parsed.data;

  let message: string | undefined;
  let prefs = snapshot.prefs;

  if (providerEnabled && Object.keys(providerEnabled).length > 0) {
    const applied = applyProviderEnabledMap(providerEnabled);
    prefs = applied.prefs;
    message = applied.message;
  }

  if (Object.keys(prefsPatch).length > 0) {
    const result = updateGatewayPreferences(prefsPatch);
    prefs = result.prefs;
    message = result.message;
  }

  return NextResponse.json({
    ok: true,
    mode: snapshot.mode,
    mock: snapshot.mock,
    editable: snapshot.editable,
    prefs,
    message,
  });
}
