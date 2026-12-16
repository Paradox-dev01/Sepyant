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

  // [BACKEND] workspaces where this user can create projects (editor or above)
  const { data: memberships } = await supabase
    .from('workspace_members')
    .select('role, workspaces(id, name, is_personal)')
    .eq('user_id', user.id)
    .in('role', ['owner', 'admin', 'editor']);
  const workspaces = (memberships || [])
    .map((m: any) => ({ id: m.workspaces.id as string, name: m.workspaces.name as string, isPersonal: !!m.workspaces.is_personal }))
    .sort((a, b) => (a.isPersonal === b.isPersonal ? a.name.localeCompare(b.name) : a.isPersonal ? -1 : 1));

  return <CreateProjectScreen userEmail={user.email || ''} projects={projects || []} workspaces={workspaces} />;
}
