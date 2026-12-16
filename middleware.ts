import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { DEV_BYPASS } from '@/lib/dev-bypass';

export async function middleware(request: NextRequest) {
  // [FRONTEND-FIRST DEV BYPASS] skip the Supabase session refresh entirely
  // while auth is bypassed in development. Original behavior below untouched.
  if (DEV_BYPASS) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request: { headers: request.headers } });

  // Read env vars into safe constants (no non-null assertions).
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // If either is missing (or empty), skip Supabase auth entirely so the app
  // still loads on localhost instead of crashing here at client creation.
  if (!supabaseUrl || !supabaseAnonKey) {
    console.warn(
      '[middleware] NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are missing or empty — skipping Supabase auth middleware. Add them to .env.local and restart the dev server.'
    );
    return NextResponse.next();
  }

  const supabase = createServerClient(
    supabaseUrl,
    supabaseAnonKey,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: any) {
          request.cookies.set({ name, value, ...options });
          response = NextResponse.next({ request: { headers: request.headers } });
          response.cookies.set({ name, value, ...options });
        },
        remove(name: string, options: any) {
          request.cookies.set({ name, value: '', ...options });
          response = NextResponse.next({ request: { headers: request.headers } });
          response.cookies.set({ name, value: '', ...options });
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // [2FA] Users who turned on two-factor sign-in must enter their code
  // before anything else. (The database refuses them too until then.)
  if (user) {
    const path = request.nextUrl.pathname;
    const open = MFA_OPEN_PATHS.some((p) => path === p || path.startsWith(p + '/'));
    if (!open) {
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        if (path.startsWith('/api/')) {
          return NextResponse.json({ error: 'Two-factor sign-in required: enter your code first.' }, { status: 401 });
        }
        const url = request.nextUrl.clone();
        url.pathname = '/mfa';
        url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
        const redirect = NextResponse.redirect(url);
        // keep any refreshed session cookies
        response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
        return redirect;
      }
    }
  }

  return response;
}

// pages a half-signed-in (password only) 2FA user may still open
const MFA_OPEN_PATHS = ['/mfa', '/login', '/signup', '/forgot-password', '/auth', '/icon.svg'];

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
