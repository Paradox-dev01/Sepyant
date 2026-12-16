import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

// [BACKEND] POST /api/invites/:token  accept an invite as the signed-in user.
// The database function checks the invite is open, not expired and sent to
// this user's email.

type Ctx = { params: Promise<{ token: string }> };

export async function POST(_req: NextRequest, ctx: Ctx) {
  const { token } = await ctx.params;
  if (!z.guid().safeParse(token).success) return NextResponse.json({ error: 'Invalid invite link' }, { status: 400 });
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });

  const { data, error } = await supabase.rpc('accept_workspace_invite', { p_token: token });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ workspaceId: data });
}
