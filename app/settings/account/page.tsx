import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER } from '@/lib/dev-bypass';
import AccountSettings from '@/components/settings/AccountSettings';

// [SETTINGS · ACCOUNT] profile, email, password, sessions, delete account.
export default async function SettingsAccountPage() {
  if (DEV_BYPASS) {
    return <AccountSettings userEmail={DEV_USER.email} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login?next=/settings/account');

  return <AccountSettings userEmail={user.email || ''} />;
}
