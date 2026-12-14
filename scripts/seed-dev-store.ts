// ============================================================================
// [FRONTEND-FIRST DEV BYPASS] — demo seed script for the mock store.
// Server-side only (imports node:fs via dev-store-persistence). Run manually
// with:  bun run scripts/seed-dev-store.ts   (from the sepyant/ directory)
//
// [SEPYANT 2.2] Seeds the three demo projects with the SAME ids the frontend
// conversation seed uses (proj-ecommerce / proj-banking / proj-expense), so
// the seeded conversations nest correctly under their projects in the sidebar
// tree and in the workspaces. One mock generation round is attached to
// proj-expense and the first three cases are flipped to "approved" so the UI
// shows all three review states (approved / needs review / draft).
//
// It writes the snapshot to /tmp/sepyant-dev-store.json (the same file the
// dev server hydrates from). Safe to re-run at any time to reset the demo.
// ============================================================================

import fs from 'node:fs';
import {
  buildMockGeneration,
  getDevTestPlans,
  restoreDevStore,
  snapshotDevStore,
  upsertDevProject,
} from '../lib/dev-bypass';
import { saveDevStore } from '../lib/dev-store-persistence';

const STORE_FILE = '/tmp/sepyant-dev-store.json';

function daysAgo(d: number): string {
  return new Date(Date.now() - d * 24 * 3600_000).toISOString();
}

// Start from a clean slate (idempotent seeding).
restoreDevStore(JSON.stringify({ version: 2, data: { projects: [], plansByProject: {}, counter: 0 } }));

// Demo projects — ids match lib/qa-mock/conversations.ts (CONVERSATION_PROJECTS).
upsertDevProject({
  id: 'proj-ecommerce',
  name: 'E-commerce Website',
  description: 'Storefront, checkout, payments and order management.',
  created_at: daysAgo(12),
  archived: false,
  locked: false,
});
upsertDevProject({
  id: 'proj-banking',
  name: 'Banking App — Mobile',
  description: 'iOS/Android onboarding, transfers and card controls.',
  created_at: daysAgo(8),
  archived: false,
  locked: false,
});
upsertDevProject({
  id: 'proj-expense',
  name: 'Expense Tracker',
  description: 'Receipt scanning, budgets and monthly reporting.',
  created_at: daysAgo(4),
  archived: false,
  locked: false,
});

const demoProjectId = 'proj-expense';

buildMockGeneration(
  demoProjectId,
  'Expense Tracker',
  'As a user, I can add an expense with an amount, category, date and an optional note. ' +
    'The app shows monthly totals per category and lets me delete or edit past expenses.'
);

// Demo variety: first three cases approved, the rest keep their generated
// review state (needs_review for cases flagged needs_verification, draft
// otherwise). Review status is derived from these flags at render time.
const plans = getDevTestPlans(demoProjectId);
let approvedCount = 0;
for (const plan of plans) {
  for (const scenario of plan.test_scenarios) {
    for (const tc of scenario.test_cases) {
      if (approvedCount < 3 && !tc.needs_verification) {
        tc.approved = true;
        approvedCount += 1;
      }
    }
  }
}

fs.writeFileSync(STORE_FILE, snapshotDevStore());
console.log(
  `[dev-bypass] seeded ${STORE_FILE}: 3 projects (proj-ecommerce, proj-banking, proj-expense), ` +
    `${plans.length} plan round(s), ${approvedCount} approved case(s)`
);
console.log('[dev-bypass] (saveDevStore also called below for parity with the server code path)');
saveDevStore();
