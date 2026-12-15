import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER } from '@/lib/dev-bypass';
import ProvidersSettings from '@/components/settings/ProvidersSettings';

// ============================================================================
// [SETTINGS · PROVIDERS (BYOK)] Key configuration status is resolved on the
// server: only the PRESENCE of the environment variables is passed down
// (booleans) — key values are never sent to the client.
// ============================================================================

export default async function SettingsProvidersPage() {
  const keyStatus = {
    openaiCompatible: Boolean(process.env.GATEWAY_OPENAI_COMPATIBLE_API_KEY),
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
  };

  if (DEV_BYPASS) {
    return <ProvidersSettings keyStatus={keyStatus} userEmail={DEV_USER.email} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  return <ProvidersSettings keyStatus={keyStatus} userEmail={user.email || ''} />;
}
