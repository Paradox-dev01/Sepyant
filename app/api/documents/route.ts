import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { DocumentInput, planToDocuments, rowToDocument, toRowData } from '@/lib/server/documents';

// ============================================================================
// [BACKEND] QA documents for the signed-in user (all projects they can access).
//   GET  /api/documents   documents rows + real test plans (read-only views)
//   POST /api/documents   create a document (QaDocument body)
// Runs as the signed-in user, so the security rules (RLS) decide access.
// ============================================================================

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const [{ data: projects }, { data: rows, error: docErr }, { data: plans, error: planErr }] = await Promise.all([
    supabase.from('projects').select('id, name'),
    supabase.from('documents').select('client_id, type, title, status, data, updated_at, project_id').order('updated_at', { ascending: false }),
    supabase
      .from('test_plans')
      .select('id, project_id, content_json, created_at, test_scenarios(title, priority, test_cases(title, preconditions, steps_json, expected_result, priority, approved, created_at))')
      .order('created_at', { ascending: false }),
  ]);
  if (docErr || planErr) {
    return NextResponse.json({ error: `Could not load documents: ${(docErr || planErr)!.message}` }, { status: 500 });
  }

  const names = new Map((projects || []).map((p) => [p.id, p.name]));
  const documents = [
    ...(rows || []).map((r) => rowToDocument(r as any, names.get(r.project_id) || 'Unknown project')),
    ...(plans || []).flatMap((p) => planToDocuments(p, names.get(p.project_id) || 'Unknown project')),
  ].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  return NextResponse.json({ documents });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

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

  // Which project: the id if given, otherwise the project name.
  let projectId = doc.projectId;
  if (!projectId && doc.project) {
    const { data: match } = await supabase.from('projects').select('id').eq('name', doc.project).order('created_at', { ascending: false }).limit(1);
    projectId = match?.[0]?.id;
  }
  if (!projectId) {
    return NextResponse.json({ error: 'Choose an existing project for this document.' }, { status: 400 });
  }

  const { error } = await supabase.from('documents').insert({
    project_id: projectId,
    client_id: doc.id,
    type: doc.type,
    title: doc.title,
    status: doc.status,
    data: toRowData(doc),
  });
  if (error) {
    return NextResponse.json({ error: `Could not save the document: ${error.message}` }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
