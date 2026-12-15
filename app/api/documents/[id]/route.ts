import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { DocumentInput, syntheticPlanId, toRowData } from '@/lib/server/documents';

// ============================================================================
// [BACKEND] One QA document.
//   PATCH  /api/documents/:id   update (title, status, content, comments, project)
//   DELETE /api/documents/:id   delete
// Ids tp-<uuid> / tcs-<uuid> are real test plans: they can't be edited here
// (use the project workspace) and deleting one deletes that test plan.
// ============================================================================

type Ctx = { params: Promise<{ id: string }> };

async function auth() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const { supabase, user } = await auth();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  if (syntheticPlanId(id)) {
    return NextResponse.json(
      { error: 'Generated test plans are edited in the project workspace (Test plans & cases).' },
      { status: 400 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = DocumentInput.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join('; ') }, { status: 400 });
  }
  const doc = parsed.data;

  const { data: existing } = await supabase.from('documents').select('id, project_id').eq('client_id', id).limit(1);
  const row = existing?.[0];
  if (!row) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

  // The project can be changed by name in the document editor.
  let projectId = row.project_id;
  if (doc.projectId) projectId = doc.projectId;
  else if (doc.project) {
    const { data: match } = await supabase.from('projects').select('id').eq('name', doc.project).limit(1);
    if (!match?.[0]) {
      return NextResponse.json({ error: `No project named "${doc.project}". Use the exact name of one of your projects.` }, { status: 400 });
    }
    projectId = match[0].id;
  }

  const { error } = await supabase
    .from('documents')
    .update({ project_id: projectId, type: doc.type, title: doc.title, status: doc.status, data: toRowData(doc) })
    .eq('id', row.id);
  if (error) return NextResponse.json({ error: `Could not update the document: ${error.message}` }, { status: 403 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const { supabase, user } = await auth();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const planId = syntheticPlanId(id);
  if (planId) {
    // refuse if the project is locked
    const { data: plan } = await supabase.from('test_plans').select('id, project_id, projects(locked)').eq('id', planId).maybeSingle();
    if (!plan) return NextResponse.json({ error: 'Test plan not found' }, { status: 404 });
    if ((plan as any).projects?.locked) {
      return NextResponse.json({ error: 'Project is locked. Unlock it to delete test plans.' }, { status: 409 });
    }
    const { data: deleted, error } = await supabase.from('test_plans').delete().eq('id', planId).select('id');
    if (error || !deleted?.length) {
      return NextResponse.json({ error: `Could not delete the test plan: ${error?.message || 'access denied'}` }, { status: 403 });
    }
    return NextResponse.json({ ok: true });
  }

  const { data: deleted, error } = await supabase.from('documents').delete().eq('client_id', id).select('id');
  if (error) return NextResponse.json({ error: `Could not delete the document: ${error.message}` }, { status: 403 });
  if (!deleted?.length) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
