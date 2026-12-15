import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DEV_BYPASS, DEV_USER, getDevProjects, getDevTestPlans } from '@/lib/dev-bypass';
import { loadDevStoreOnce } from '@/lib/dev-store-persistence';
import ProjectsOverview from './projects-overview';

export type DashboardProject = {
  id: string;
  name: string;
  description?: string | null;
  created_at?: string | null;
  archived?: boolean;
  locked?: boolean;
  // Counted from the dev store in bypass mode; omitted (undefined) when the
  // real backend is connected and no count is available yet.
  testCases?: number;
};

export default async function AllProjectsPage() {
  // [SEPYANT 2.3] /projects/all is the full projects overview (the previous
  // /projects dashboard): project cards, archived disclosure and recent
  // standalone chats. The landing surface /projects is now the calm welcome
  // screen, and creation lives at /projects/new.
  if (DEV_BYPASS) {
    // [DEV MOCK PERSISTENCE] hydrate the mock store from disk (first access
    // in this server process only) so crafted demo data survives restarts.
    loadDevStoreOnce();
    const devProjects = getDevProjects();
    const projects: DashboardProject[] = devProjects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      created_at: p.created_at,
      archived: p.archived,
      locked: p.locked,
      testCases: getDevTestPlans(p.id).reduce(
        (sum, plan) => sum + plan.test_scenarios.reduce((n, s) => n + s.test_cases.length, 0),
        0
      ),
    }));
    return <ProjectsOverview userEmail={DEV_USER.email} projects={projects} />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: projects } = await supabase
    .from('projects')
    .select('id, name, description, archived, locked, created_at')
    .order('created_at', { ascending: false });

  return <ProjectsOverview userEmail={user.email || ''} projects={projects || []} />;
}
