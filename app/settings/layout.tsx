import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER } from '@/lib/dev-bypass';
import SettingsShell from '@/components/settings/SettingsShell';

export const metadata = {
  title: 'Settings — Sepyant',
};

// ============================================================================
// [SETTINGS AREA] Shared auth + shell for every /settings/* route.
// Same auth pattern as the other pages: dev-bypass branch first, original
// Supabase flow untouched below. Refreshing or deep-linking any settings
// route lands here directly — no redirect to /projects.
// ============================================================================

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  if (DEV_BYPASS) {
    return <SettingsShell userEmail={DEV_USER.email}>{children}</SettingsShell>;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  return <SettingsShell userEmail={user.email || ''}>{children}</SettingsShell>;
}
