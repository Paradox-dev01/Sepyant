import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appOrigin, forbidden, INVITABLE_ROLES, isManager, workspaceContext } from '@/lib/server/workspaces';

// [BACKEND] POST   /api/workspaces/:id/invites {email, role}   invite (owner/admin); returns the link
//           DELETE /api/workspaces/:id/invites?inviteId=<id>   revoke an open invite
// No email is sent yet: the invited person sees a notification when signed in
// with that email, and the inviter can copy the link and send it.

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  if (!isManager(w.role)) return forbidden();

  const parsed = z
    .object({ email: z.email('Enter a valid email address').transform((e) => e.trim().toLowerCase()), role: z.enum(INVITABLE_ROLES) })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { email, role } = parsed.data;

  // already a member?
  const { data: members } = await w.supabase.from('workspace_members').select('user_id').eq('workspace_id', id);
  const ids = (members || []).map((m) => m.user_id);
  if (ids.length) {
    const { data: existing } = await w.supabase.from('profiles').select('id').in('id', ids).ilike('email', email);
    if (existing?.length) return NextResponse.json({ error: `${email} is already a member.` }, { status: 409 });
  }
  // an older open invite for the same email is replaced
  await w.supabase.from('workspace_invites').delete().eq('workspace_id', id).eq('email', email).is('accepted_at', null);

  const { data, error } = await w.supabase
    .from('workspace_invites')
    .insert({ workspace_id: id, email, role, invited_by: w.user.id })
    .select('token')
    .single();
  if (error || !data) return NextResponse.json({ error: `Could not create the invite: ${error?.message}` }, { status: 403 });
  return NextResponse.json({ link: `${appOrigin(req.nextUrl.origin)}/invite/${data.token}` });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const w = await workspaceContext(id);
  if ('error' in w) return w.error;
  if (!isManager(w.role)) return forbidden();

  const inviteId = req.nextUrl.searchParams.get('inviteId') || '';
  if (!z.guid().safeParse(inviteId).success) return NextResponse.json({ error: 'Invalid invite id' }, { status: 400 });
  const { data, error } = await w.supabase.from('workspace_invites').delete().eq('id', inviteId).eq('workspace_id', id).select('id');
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  if (!data?.length) return NextResponse.json({ error: 'Invite not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
