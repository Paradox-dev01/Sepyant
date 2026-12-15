import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER, getDevProjects } from '@/lib/dev-bypass';
import { loadDevStoreOnce } from '@/lib/dev-store-persistence';
import CreateProjectScreen from './create-screen';

export default async function NewProjectPage() {
  // [SEPYANT 2.3] Main-area project creation — the destination of the sidebar
  // "New project" action. No creation forms live in the sidebar itself; this
  // screen replaces the welcome surface, creates the project and (client-side)
  // its first conversation, then opens the project workspace with the AI
  // conversation ready via ?chat=<conversationId>.
  if (DEV_BYPASS) {
    loadDevStoreOnce();
    return (
      <CreateProjectScreen
        userEmail={DEV_USER.email}
        projects={getDevProjects().map((p) => ({ id: p.id, name: p.name }))}
      />
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: projects } = await supabase
    .from('projects')
    .select('id, name, archived, locked')
    .order('created_at', { ascending: false });

  return <CreateProjectScreen userEmail={user.email || ''} projects={projects || []} />;
}
