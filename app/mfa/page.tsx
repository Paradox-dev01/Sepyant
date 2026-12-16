'use client';

// ============================================================================
// [2FA] Second sign-in step. Users who turned on two-factor sign-in land here
// after their password or Google sign-in (the middleware sends them), enter
// the 6-digit code from their authenticator app, then continue to ?next=.
// ============================================================================

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { nextFromLocation } from '@/lib/safe-next';

export default function MfaPage() {
  const router = useRouter();
  const supabase = DEV_BYPASS ? null : createClient();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void (async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) {
        setError(error.message);
      } else {
        const totp = data.totp.find((f) => f.status === 'verified');
        if (totp) setFactorId(totp.id);
        else {
          // nothing to check (e.g. two-factor was just turned off)
          router.replace(nextFromLocation());
          return;
        }
      }
      setReady(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on load
  }, []);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase || !factorId) return;
    setLoading(true);
    setError('');
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (error) {
      setLoading(false);
      setError(/invalid|expired/i.test(error.message) ? 'That code is not valid. Check the time on your phone and try the newest code.' : error.message);
      setCode('');
      return;
    }
    router.push(nextFromLocation());
    router.refresh();
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-background to-[var(--sep-bg)] px-4">
      <form onSubmit={verify} className="w-full max-w-sm bg-surface border border-border rounded-xl p-7 shadow-2xl shadow-black/20 dark:shadow-black/40">
        <h1 className="text-xl font-semibold">Two-factor sign-in</h1>
        <p className="text-muted text-sm mt-1 mb-5">Open your authenticator app and enter the 6-digit code for Sepyant.</p>

        {error && <p className="text-danger text-sm mb-4 bg-danger/10 border border-danger/40 rounded-lg px-3 py-2">{error}</p>}

        <label htmlFor="mfa-code" className="text-xs text-muted mb-1.5 block">Code</label>
        <input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          placeholder="123456"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          disabled={!ready}
          className="w-full mb-5 px-3 py-2.5 rounded-lg bg-background border border-border text-lg tracking-[0.4em] text-center focus:outline-none focus:border-primary transition-colors"
        />
        <button type="submit" disabled={loading || !ready || code.length !== 6} className="w-full bg-primary hover:bg-primary/90 text-white rounded-lg py-2.5 text-sm font-medium disabled:opacity-50 transition-colors">
          {loading ? 'Checking...' : 'Continue'}
        </button>

        <p className="text-muted text-xs mt-5 leading-relaxed">
          Lost your phone? Ask your workspace owner or the Sepyant admin to reset two-factor sign-in for your account.
        </p>
        <p className="text-sm mt-3 text-center">
          <button type="button" onClick={() => void signOut()} className="text-primary hover:underline">
            Sign out
          </button>
        </p>
      </form>
    </div>
  );
}
