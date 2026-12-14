// ============================================================================
// [GATEWAY DASHBOARD WIRING] Production-mode request authorization
// ============================================================================
// FRONTEND-ONLY MODE NEVER CALLS ANYTHING IN THIS FILE. The Supabase client
// is imported statically but constructed lazily inside the check below, and
// every /api/gateway route invokes the check ONLY when the gateway is running
// in production mode. In frontend-only mode there are zero Supabase calls,
// matching the existing DEV_BYPASS contract.
//
// Production-mode read endpoints (status/config/usage/logs) require a
// authenticated session, consistent with the existing /api/ai/* routes.
// ============================================================================

import { createClient } from '@/lib/supabase/server';

export async function requireProductionUser(): Promise<
  { ok: true; userId: string } | { ok: false }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };
  return { ok: true, userId: user.id };
}
