import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// After Google login, Supabase redirects here with a ?code= param.
// We exchange it for a real session, then send the user into the app.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');

  if (code) {
    const supabase = await createClient(); // async since Next.js 15
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}/projects`);
    }
  }

  // no code, or the exchange failed: back to login with a reason
  return NextResponse.redirect(`${origin}/login?error=auth_callback`);
}