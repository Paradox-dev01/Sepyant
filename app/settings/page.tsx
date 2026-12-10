import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER } from '@/lib/dev-bypass';
import GeneralSettings from '@/components/settings/GeneralSettings';

// [SETTINGS · GENERAL] Workspace defaults: appearance, account and the
// configured AI provider summary. Same auth pattern as the other pages.
export default async function SettingsGeneralPage() {
  if (DEV_BYPASS) {
    return <GeneralSettings userEmail={DEV_USER.email} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  return <GeneralSettings userEmail={user.email || ''} />;
}
