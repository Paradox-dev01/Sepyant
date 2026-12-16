import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { safeNext } from '@/lib/safe-next';

// After Google login, email confirmation or a password-reset link, Supabase
// redirects here with a ?code= param. We exchange it for a real session, then
// send the user on: to ?next= (e.g. an invite or /reset-password) if given,
// otherwise into the app.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = safeNext(searchParams.get('next'));

  if (code) {
    const supabase = await createClient(); // async since Next.js 15
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // Email change with "secure email change": the FIRST of the two links only
  // carries a message ("confirm the link sent to the other address").
  const message = searchParams.get('message');
  if (!code && message) {
    const sep = next.includes('?') ? '&' : '?';
    return NextResponse.redirect(`${origin}${next}${sep}notice=${encodeURIComponent(message.slice(0, 200))}`);
  }

  // no code, or the exchange failed: back to login with a reason
  return NextResponse.redirect(`${origin}/login?error=auth_callback`);
}