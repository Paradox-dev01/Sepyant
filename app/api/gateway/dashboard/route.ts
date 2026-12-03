// ============================================================================
// GET /api/gateway/dashboard — consolidated gateway snapshot for the dashboard
// UI. Reads ONLY the gateway facade's report APIs (status/config/usage) plus
// the shared ring-buffer tracker for per-attempt logs.
//
// FRONTEND-ONLY MODE: no Supabase call, no credential access, no real
// provider. PRODUCTION MODE: requires an authenticated session (same policy
// as the existing /api/ai/* routes) and returns the real gateway's data.
// ============================================================================

import { NextResponse } from 'next/server';
import { getDashboardSnapshot } from '@/lib/ai-gateway/server';
import { requireProductionUser } from '@/lib/ai-gateway/route-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const snapshot = getDashboardSnapshot();

  if (snapshot.mode === 'production') {
    const auth = await requireProductionUser();
    if (!auth.ok) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
  }

  return NextResponse.json({ ok: true, ...snapshot });
}
