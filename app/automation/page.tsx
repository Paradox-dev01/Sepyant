import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER, getDevProjects } from '@/lib/dev-bypass';
import { loadDevStoreOnce } from '@/lib/dev-store-persistence';
import AutomationView from '@/components/automation/AutomationView';

// ============================================================================
// [SEPYANT 2.0] Automation route (Phase 4 — automation framework support).
// Script generation itself stays frontend-only (client-side mock store +
// local script templates); in dev bypass the view additionally reads the
// selected project's approved cases from the dev-only /api/dev/test-cases
// route. This server component supplies the project list (shared sidebar +
// the Step 1 project selector) and the user email, following the same auth
// pattern as the other pages: dev-bypass branch first, original Supabase flow
// untouched below.
// ============================================================================

export default async function AutomationPage() {
  if (DEV_BYPASS) {
    loadDevStoreOnce();
    return <AutomationView userEmail={DEV_USER.email} projects={getDevProjects().map((p) => ({ id: p.id, name: p.name }))} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: projects } = await supabase.from('projects').select('id, name, archived, locked').order('created_at', { ascending: false });

  return <AutomationView userEmail={user.email || ''} projects={(projects || []).map((p) => ({ id: p.id, name: p.name }))} />;
}
