import { NextRequest, NextResponse } from 'next/server';
import {
  DEV_BYPASS,
  createDevProject,
  deleteDevProject,
  getDevProjects,
  updateDevProject,
} from '@/lib/dev-bypass';
import { loadDevStoreOnce, saveDevStore } from '@/lib/dev-store-persistence';

// ============================================================================
// [FRONTEND-FIRST DEV BYPASS] — dev-only helper route for the mock project
// store. Client components cannot mutate server-module state directly, so
// this route stands in for the Supabase inserts/updates while auth/backend
// are bypassed. It answers 404 unless the dev bypass flag is active, and is
// unreachable in production (flag requires NODE_ENV=development).
//
// [SEPYANT 2.2] Adds PATCH (rename / description / archive / lock) and
// DELETE (project + its dev-store test plans). Conversation detaching on
// delete is handled client-side by the component performing the delete
// (conversations live in the browser mock store, not here).
// Full restore: delete this file together with lib/dev-bypass.ts.
// ============================================================================

export async function GET() {
  if (!DEV_BYPASS) {
    return NextResponse.json({ error: 'Not available' }, { status: 404 });
  }
  loadDevStoreOnce();
  return NextResponse.json({ projects: getDevProjects(), devMock: true });
}

export async function POST(req: NextRequest) {
  if (!DEV_BYPASS) {
    return NextResponse.json({ error: 'Not available' }, { status: 404 });
  }
  loadDevStoreOnce();

  let body: { name?: string; description?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = body?.name?.trim();
  if (!name) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 });
  }

  const project = createDevProject(name, typeof body?.description === 'string' ? body.description : undefined);
  // [DEV MOCK PERSISTENCE] keep the crafted demo scenario across restarts.
  saveDevStore();
  return NextResponse.json({ project, devMock: true });
}

export async function PATCH(req: NextRequest) {
  if (!DEV_BYPASS) {
    return NextResponse.json({ error: 'Not available' }, { status: 404 });
  }
  loadDevStoreOnce();

  let body: {
    id?: string;
    name?: string;
    description?: string | null;
    archived?: boolean;
    locked?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body?.id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }
  if (body.name !== undefined && !body.name.trim()) {
    return NextResponse.json({ error: 'name cannot be empty' }, { status: 400 });
  }

  const project = updateDevProject(body.id, {
    name: body.name,
    description: body.description,
    archived: body.archived,
    locked: body.locked,
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  saveDevStore();
  return NextResponse.json({ project, devMock: true });
}

export async function DELETE(req: NextRequest) {
  if (!DEV_BYPASS) {
    return NextResponse.json({ error: 'Not available' }, { status: 404 });
  }
  loadDevStoreOnce();

  const id = req.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id query parameter is required' }, { status: 400 });
  }

  const ok = deleteDevProject(id);
  if (!ok) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  saveDevStore();
  return NextResponse.json({ ok: true, devMock: true });
}
