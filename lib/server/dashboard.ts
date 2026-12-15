// ============================================================================
// [BACKEND] Real data for the Test Quality Dashboard, built from the signed-in
// user's projects, requirements, test plans, scenarios and test cases. It has
// exactly the shape of the demo dataset (lib/dashboard-mock.ts), so the
// dashboard screen renders it unchanged.
//
// Definitions (kept simple and explainable):
//   approved  = test cases marked approved
//   rejected  = test cases with status 'rejected'
//   pending   = the rest
//   coverage  = % of requirements that have at least one test plan
//   modules   = scenarios (grouped by title), coverage = approved / cases
//   daily     = last 90 days: cases created per day + coverage on that day
//   gaps / recommendations = rule-based from the numbers above (no AI)
// ============================================================================

import type { createClient } from '@/lib/supabase/server';
import type { DashboardProjectData, DashboardGap, DashboardRecommendation, DashboardModule, DailyPoint, RiskLevel } from '@/lib/dashboard-mock';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = 90;
const TARGET = 80;

const risk = (p: unknown): RiskLevel => {
  const v = String(p || '').toLowerCase();
  return v === 'critical' || v === 'high' ? 'high' : v === 'low' ? 'low' : 'medium';
};
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

type Supa = Awaited<ReturnType<typeof createClient>>;

export async function buildDashboardData(supabase: Supa, projects: { id: string; name: string }[]): Promise<DashboardProjectData[]> {
  const [{ data: reqs }, { data: plans }] = await Promise.all([
    supabase.from('requirements').select('id, project_id, created_at'),
    supabase
      .from('test_plans')
      .select('id, project_id, requirement_id, created_at, test_scenarios(title, priority, test_cases(approved, status, created_at))'),
  ]);

  const today = new Date();
  const days: Date[] = Array.from({ length: DAYS }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DAYS - 1 - i)));

  const result = projects.map((project) => {
    const pReqs = (reqs || []).filter((r) => r.project_id === project.id);
    const pPlans = (plans || []).filter((p: any) => p.project_id === project.id) as any[];
    const scenarios = pPlans.flatMap((p) => (p.test_scenarios || []) as any[]);
    const cases = scenarios.flatMap((s) => (s.test_cases || []) as any[]);

    const approved = cases.filter((c) => c.approved).length;
    const rejected = cases.filter((c) => !c.approved && c.status === 'rejected').length;
    const pending = cases.length - approved - rejected;

    // requirement -> date it first got a test plan
    const firstPlan = new Map<string, string>();
    for (const p of pPlans) {
      if (!p.requirement_id) continue;
      const prev = firstPlan.get(p.requirement_id);
      if (!prev || p.created_at < prev) firstPlan.set(p.requirement_id, p.created_at);
    }
    const covered = pReqs.filter((r) => firstPlan.has(r.id)).length;
    const overall = Math.round(pct(covered, pReqs.length));

    // modules = scenarios grouped by title
    const byTitle = new Map<string, DashboardModule>();
    for (const s of scenarios) {
      const name = String(s.title || 'Untitled scenario');
      const m = byTitle.get(name) || { name, cases: 0, covered: 0, scenarios: { high: 0, medium: 0, low: 0 } };
      const sc = (s.test_cases || []) as any[];
      m.cases += sc.length;
      m.covered += sc.filter((c) => c.approved).length;
      m.scenarios[risk(s.priority)] += 1;
      byTitle.set(name, m);
    }
    const modules = [...byTitle.values()].sort((a, b) => b.cases - a.cases).slice(0, 12);

    // daily series
    const createdPerDay = new Map<string, number>();
    for (const c of cases) {
      const k = dayKey(new Date(c.created_at));
      createdPerDay.set(k, (createdPerDay.get(k) || 0) + 1);
    }
    const daily: DailyPoint[] = days.map((d) => {
      const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toISOString();
      const reqsByDay = pReqs.filter((r) => r.created_at < end);
      const coveredByDay = reqsByDay.filter((r) => (firstPlan.get(r.id) || '9999') < end).length;
      return {
        iso: dayKey(d),
        label: `${MONTHS[d.getMonth()]} ${d.getDate()}`,
        coverage: pct(coveredByDay, reqsByDay.length),
        generated: createdPerDay.get(dayKey(d)) || 0,
      };
    });

    // gaps
    const gaps: DashboardGap[] = [];
    const uncovered = pReqs.length - covered;
    if (uncovered > 0) {
      gaps.push({
        id: `${project.id}-req`,
        severity: 'high',
        module: 'Requirements',
        title: `${uncovered} requirement${uncovered === 1 ? '' : 's'} without a test plan`,
        description: 'These requirements were saved but no test plan was generated for them.',
        suggestion: 'Open the project and generate a test plan from the requirement.',
      });
    }
    for (const s of scenarios) {
      const sc = (s.test_cases || []) as any[];
      if (sc.length === 0 || sc.some((c) => c.approved)) continue;
      gaps.push({
        id: `${project.id}-${gaps.length}`,
        severity: risk(s.priority),
        module: String(s.title || 'Scenario'),
        title: `No approved cases in "${s.title}"`,
        description: `${sc.length} test case${sc.length === 1 ? ' is' : 's are'} still waiting for review.`,
        suggestion: 'Review and approve its test cases in the project workspace.',
      });
      if (gaps.length >= 20) break;
    }

    // recommendations
    const recommendations: DashboardRecommendation[] = [];
    if (pending > 0) {
      recommendations.push({
        id: `${project.id}-rec-review`,
        priority: pending > 10 ? 'high' : 'medium',
        title: `Review ${pending} pending test case${pending === 1 ? '' : 's'}`,
        rationale: `${approved} of ${cases.length} cases are approved (${pct(approved, cases.length)}%).`,
        action: 'Open the project, check each case and approve or edit it.',
        impact: `+${pct(pending, cases.length)}% approval`,
      });
    }
    if (pReqs.length > 0 && overall < TARGET) {
      recommendations.push({
        id: `${project.id}-rec-coverage`,
        priority: 'high',
        title: 'Raise requirement coverage',
        rationale: `${covered} of ${pReqs.length} requirements have a test plan (${overall}%, target ${TARGET}%).`,
        action: 'Generate test plans for the requirements without one.',
        impact: `+${TARGET - overall}% coverage`,
      });
    }
    const thinHigh = [...byTitle.values()].filter((m) => m.scenarios.high > 0 && m.cases < 2);
    if (thinHigh.length) {
      recommendations.push({
        id: `${project.id}-rec-highrisk`,
        priority: 'medium',
        title: `Add cases to ${thinHigh.length} high-risk scenario${thinHigh.length === 1 ? '' : 's'}`,
        rationale: `High-risk scenarios with fewer than 2 cases: ${thinHigh.slice(0, 3).map((m) => m.name).join(', ')}.`,
        action: 'Generate negative and boundary cases for these scenarios.',
        impact: 'Lower release risk',
      });
    }
    if (cases.length === 0) {
      recommendations.push({
        id: `${project.id}-rec-start`,
        priority: 'medium',
        title: 'Generate the first test plan',
        rationale: 'This project has no test cases yet.',
        action: 'Open the project, paste a requirement and choose Generate → Test Plan.',
        impact: 'Start coverage',
      });
    }

    const sev = (s: any) => risk(s.priority);
    return {
      id: project.id,
      name: project.name,
      tagline: `${pPlans.length} test plan${pPlans.length === 1 ? '' : 's'} · ${cases.length} cases · ${pReqs.length} requirement${pReqs.length === 1 ? '' : 's'}`,
      totals: { cases: cases.length, approved, pending, rejected },
      coverage: { overall, target: TARGET, coveredRequirements: covered, totalRequirements: pReqs.length },
      scenarios: {
        total: scenarios.length,
        high: scenarios.filter((s) => sev(s) === 'high').length,
        medium: scenarios.filter((s) => sev(s) === 'medium').length,
        low: scenarios.filter((s) => sev(s) === 'low').length,
      },
      modules,
      daily,
      gaps,
      recommendations,
    } satisfies DashboardProjectData;
  });

  if (result.length > 0) return result;
  // No projects yet: one empty dataset so the screen still renders.
  return [
    {
      id: 'none',
      name: 'No projects yet',
      tagline: 'Create a project and generate a test plan to see real numbers here.',
      totals: { cases: 0, approved: 0, pending: 0, rejected: 0 },
      coverage: { overall: 0, target: TARGET, coveredRequirements: 0, totalRequirements: 0 },
      scenarios: { total: 0, high: 0, medium: 0, low: 0 },
      modules: [],
      daily: days.map((d) => ({ iso: dayKey(d), label: `${MONTHS[d.getMonth()]} ${d.getDate()}`, coverage: 0, generated: 0 })),
      gaps: [],
      recommendations: [],
    },
  ];
}
