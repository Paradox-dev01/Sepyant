import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { removeProjectFiles } from '@/lib/server/storage-cleanup';

// ============================================================================
// [BACKEND] The signed-in user's own account.
//   GET    /api/account               profile, sign-in methods, deletion blockers
//   PATCH  /api/account {fullName?, avatarUrl?}  display name, profile photo
//   DELETE /api/account {confirm}     delete the account (confirm = own email)
//
// Email and password changes happen in the browser with supabase.auth
// (they need the user's own session and Supabase's confirmation emails).
// Deleting uses admin rights, but only for the signed-in user's own id and
// only after the database clean-up refused nothing.
// ============================================================================

async function signedIn() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET() {
  const { supabase, user } = await signedIn();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const [{ data: profile }, { data: blockers }] = await Promise.all([
    supabase.from('profiles').select('full_name, avatar_url').eq('id', user.id).maybeSingle(),
    supabase.rpc('account_deletion_blockers'),
  ]);
  const providers = Array.from(new Set((user.identities || []).map((i) => i.provider)));

  return NextResponse.json({
    userId: user.id,
    email: user.email || '',
    newEmail: user.new_email || null, // pending email change, if any
    fullName: profile?.full_name || '',
    avatarUrl: profile?.avatar_url || null,
    providers, // e.g. ["google"], ["email"], ["email","google"]
    createdAt: user.created_at,
    blockers: (blockers || []).map((b: { workspace_id: string; workspace_name: string; other_members: number }) => ({
      id: b.workspace_id,
      name: b.workspace_name,
      members: Number(b.other_members),
    })),
  });
}

export async function PATCH(req: NextRequest) {
  const { supabase, user } = await signedIn();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const parsed = z
    .object({
      fullName: z.string().trim().min(1, 'Name is required').max(80, 'Name is too long (max 80 characters)').optional(),
      // a photo uploaded to the avatars bucket (the database re-checks the folder), or null to remove
      avatarUrl: z.string().url().max(500).nullable().optional(),
    })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { fullName, avatarUrl } = parsed.data;
  if (fullName === undefined && avatarUrl === undefined) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });

  const patch: { full_name?: string; avatar_url?: string | null } = {};
  if (fullName !== undefined) patch.full_name = fullName;
  if (avatarUrl !== undefined) patch.avatar_url = avatarUrl;
  const { error } = await supabase.from('profiles').update(patch).eq('id', user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  // keep the auth record in step (shown by Supabase and used for new sessions)
  if (fullName !== undefined) await supabase.auth.updateUser({ data: { full_name: fullName } });

  // removing the photo: also delete the stored files
  if (avatarUrl === null) {
    const { data: files } = await supabase.storage.from('avatars').list(user.id);
    if (files?.length) await supabase.storage.from('avatars').remove(files.map((f) => `${user.id}/${f.name}`));
  }
  return NextResponse.json({ ok: true, fullName, avatarUrl });
}

export async function DELETE(req: NextRequest) {
  const { supabase, user } = await signedIn();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const parsed = z.object({ confirm: z.string() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success || parsed.data.confirm.trim().toLowerCase() !== (user.email || '').toLowerCase()) {
    return NextResponse.json({ error: 'Type your email address exactly to confirm.' }, { status: 400 });
  }

  // 1. Teams the user still owns with other members stop the deletion.
  const { data: blockers } = await supabase.rpc('account_deletion_blockers');
  if (blockers && blockers.length > 0) {
    const names = blockers.map((b: { workspace_name: string }) => `"${b.workspace_name}"`).join(', ');
    return NextResponse.json(
      { error: `You still own ${names} with other members. Transfer ownership to someone else or delete the workspace first.` },
      { status: 409 }
    );
  }

  const admin = createAdminClient();

  // 2. Database clean-up (hands team projects to their team owner, removes the
  //    personal workspace and solo teams). Returns the removed project ids.
  const { data: removedIds, error: prepError } = await admin.rpc('prepare_account_deletion', { p_user_id: user.id });
  if (prepError) return NextResponse.json({ error: prepError.message }, { status: 409 });

  // 3. Their files. A storage hiccup must not keep the account alive: log it.
  try {
    await removeProjectFiles((removedIds as string[] | null) || []);
  } catch (err) {
    console.error('[sepyant] account deletion: file cleanup failed:', (err as Error)?.message);
  }

  // 3b. Their profile photos
  try {
    const { data: photos } = await admin.storage.from('avatars').list(user.id);
    if (photos?.length) await admin.storage.from('avatars').remove(photos.map((f) => `${user.id}/${f.name}`));
  } catch (err) {
    console.error('[sepyant] account deletion: photo cleanup failed:', (err as Error)?.message);
  }

  // 4. The account itself (profile, memberships, chats, notifications go by cascade).
  const { error: delError } = await admin.auth.admin.deleteUser(user.id);
  if (delError) return NextResponse.json({ error: `Could not delete the account: ${delError.message}` }, { status: 500 });

  await supabase.auth.signOut().catch(() => {});
  return NextResponse.json({ ok: true });
}
