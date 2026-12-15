import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER } from '@/lib/dev-bypass';
import RoutingFallbackSettings from '@/components/settings/RoutingFallbackSettings';

// [SETTINGS · ROUTING & FALLBACK] Same auth pattern as the other settings
// pages; the data itself comes from the gateway API via the client component.
export default async function SettingsRoutingPage() {
  if (DEV_BYPASS) {
    return <RoutingFallbackSettings userEmail={DEV_USER.email} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  return <RoutingFallbackSettings userEmail={user.email || ''} />;
}
