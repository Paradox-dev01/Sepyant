// ============================================================================
// [BACKEND] Shared helpers for the documents API.
//
// The frontend works with QaDocument objects (lib/qa-mock/documents.ts).
// In the database:
//   - public.documents rows store one QaDocument each (id = client_id).
//   - Real test plans (public.test_plans + scenarios + cases) are shown in
//     the library as two read-only documents each:
//       tp-<plan uuid>   type 'test-plan'      (plan summary)
//       tcs-<plan uuid>  type 'test-case-set'  (all its test cases)
//     They are edited in the project workspace; deleting either one deletes
//     the generated test plan with its scenarios and cases.
// ============================================================================

import { z } from 'zod';

export const PLAN_PREFIX = 'tp-';
export const CASESET_PREFIX = 'tcs-';

export function syntheticPlanId(id: string): string | null {
  for (const p of [PLAN_PREFIX, CASESET_PREFIX]) {
    if (id.startsWith(p)) {
      const rest = id.slice(p.length);
      return z.guid().safeParse(rest).success ? rest : null;
    }
  }
  return null;
}

const DOC_TYPES = ['bug-report', 'test-plan', 'test-case-set', 'execution-summary', 'tech-doc', 'regression-report'] as const;

export const DocumentInput = z.object({
  id: z.string().trim().min(1).max(100),
  type: z.enum(DOC_TYPES),
  title: z.string().trim().min(1, 'title is required').max(300),
  status: z.enum(['draft', 'in-review', 'final']).default('draft'),
  project: z.string().max(200).optional(),
  projectId: z.guid().optional(),
  owner: z.string().max(200).optional(),
  updatedAt: z.string().optional(),
  comments: z.array(z.any()).max(500).default([]),
  content: z.any(),
  resourcesUsed: z.array(z.object({ name: z.string(), kind: z.enum(['file', 'url']) })).optional(),
});
export type DocumentInputT = z.infer<typeof DocumentInput>;

export function toRowData(d: DocumentInputT) {
  return {
    owner: d.owner ?? '',
    comments: d.comments ?? [],
    content: d.content ?? {},
    resourcesUsed: d.resourcesUsed,
  };
}

type DocRow = {
  client_id: string;
  type: string;
  title: string;
  status: string;
  data: any;
  updated_at: string;
  project_id: string;
};

export function rowToDocument(row: DocRow, projectName: string) {
  return {
    id: row.client_id,
    type: row.type,
    title: row.title,
    status: row.status,
    project: projectName,
    projectId: row.project_id,
    owner: row.data?.owner || '',
    updatedAt: row.updated_at,
    comments: Array.isArray(row.data?.comments) ? row.data.comments : [],
    content: row.data?.content ?? {},
    ...(row.data?.resourcesUsed ? { resourcesUsed: row.data.resourcesUsed } : {}),
  };
}

const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === 'string' && v.trim() ? [v.trim()] : [];

/** Turns one real test plan into the two library documents. */
export function planToDocuments(plan: any, projectName: string) {
  const c = plan.content_json || {};
  const scenarios: any[] = plan.test_scenarios || [];
  const cases: any[] = scenarios.flatMap((s) =>
    (s.test_cases || []).map((tc: any) => ({ ...tc, scenarioTitle: s.title }))
  );
  cases.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const allApproved = cases.length > 0 && cases.every((tc) => tc.approved);
  const status = allApproved ? 'final' : cases.some((tc) => tc.approved) ? 'in-review' : 'draft';
  const date = new Date(plan.created_at).toISOString().slice(0, 10);
  const base = {
    project: projectName,
    projectId: plan.project_id,
    status,
    owner: 'AI generated',
    updatedAt: plan.created_at,
    comments: [],
  };

  return [
    {
      ...base,
      id: `${PLAN_PREFIX}${plan.id}`,
      type: 'test-plan',
      title: `Test plan · ${projectName} · ${date}`,
      content: {
        objectives: String(c.overview || ''),
        scopeIn: asList(c.scope),
        scopeOut: asList(c.out_of_scope),
        strategy: String(c.testing_approach || ''),
        resources: [],
        risks: scenarios.filter((s) => ['high', 'critical'].includes(String(s.priority))).map((s) => s.title),
        entryCriteria: [],
        exitCriteria: [],
      },
    },
    {
      ...base,
      id: `${CASESET_PREFIX}${plan.id}`,
      type: 'test-case-set',
      title: `Test cases · ${projectName} · ${date} (${cases.length})`,
      content: {
        cases: cases.map((tc, i) => ({
          id: `TC-${String(i + 1).padStart(3, '0')}`,
          title: tc.title,
          preconditions: tc.preconditions || '',
          steps: Array.isArray(tc.steps_json) ? tc.steps_json.map(String) : [],
          expected: tc.expected_result || '',
          priority: tc.priority || 'medium',
          category: tc.scenarioTitle || '',
        })),
      },
    },
  ];
}
