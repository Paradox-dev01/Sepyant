import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER, getDevProjects } from '@/lib/dev-bypass';
import { loadDevStoreOnce } from '@/lib/dev-store-persistence';
import WelcomeScreen from './welcome-screen';

export default async function ProjectsPage() {
  // [SEPYANT 2.3] /projects is the calm welcome screen: a greeting and a chat
  // composer, nothing else. The projects overview (cards, archived disclosure,
  // recent chats) lives at /projects/all; project creation at /projects/new —
  // both reachable from the sidebar. The project list below only feeds the
  // sidebar navigation.
  if (DEV_BYPASS) {
    // [DEV MOCK PERSISTENCE] hydrate the mock store from disk (first access
    // in this server process only) so crafted demo data survives restarts.
    loadDevStoreOnce();
    return (
      <WelcomeScreen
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

  return <WelcomeScreen userEmail={user.email || ''} projects={projects || []} />;
}
