import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// [BACKEND] GET /api/notifications — the signed-in user's latest 50 notifications.
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { data, error } = await supabase
    .from('notifications')
    .select('id, kind, title, body, href, read, created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return NextResponse.json({ error: `Could not load notifications: ${error.message}` }, { status: 500 });

  const notifications = (data || []).map((n) => ({
    id: n.id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    actor: 'Sepyant',
    at: n.created_at,
    read: n.read,
    ...(n.href ? { href: n.href } : {}),
  }));
  return NextResponse.json({ notifications });
}

// Notifications are created by the database (triggers), not by the app.
export async function POST() {
  return NextResponse.json({ error: 'Notifications are created automatically.' }, { status: 405 });
}
