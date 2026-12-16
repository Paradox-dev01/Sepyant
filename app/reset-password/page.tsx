'use client';

// ============================================================================
// [AUTH] Choose a new password. Reached from the reset email link (via
// /auth/callback, which signs the user in for this). Also works for any
// signed-in user who wants to change their password.
// ============================================================================

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import PasswordInput from '@/components/auth/PasswordInput';

export default function ResetPasswordPage() {
  const router = useRouter();
  const supabase = DEV_BYPASS ? null : createClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!supabase) return setSignedIn(false);
    supabase.auth.getUser().then(({ data }) => {
      setSignedIn(!!data.user);
      setEmail(data.user?.email || '');
    });
  }, [supabase]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setError('');
    if (password !== confirm) return setError('The two passwords do not match.');
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (error) return setError(error.message);
    setDone(true);
    window.setTimeout(() => {
      router.push('/projects');
      router.refresh();
    }, 1500);
  }

  const inputClass = 'w-full mb-3 px-3 py-2.5 rounded-lg bg-background border border-border text-sm focus:outline-none focus:border-primary transition-colors';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-background to-[var(--sep-bg)] px-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-surface border border-border rounded-xl p-7 shadow-2xl shadow-black/20 dark:shadow-black/40">
        <h1 className="text-xl font-semibold">Choose a new password</h1>

        {signedIn === null && <p className="text-muted text-sm mt-3">Checking your link…</p>}

        {signedIn === false && (
          <>
            <p className="text-sm mt-3 mb-4 bg-danger/10 border border-danger/40 rounded-lg px-3 py-3">
              This reset link has expired or was already used. Request a new one.
            </p>
            <Link href="/forgot-password" className="text-primary text-sm hover:underline">Send a new reset link</Link>
          </>
        )}

        {signedIn && done && (
          <p className="text-sm mt-3 bg-primary/10 border border-primary/40 rounded-lg px-3 py-3">Password changed. Taking you to your projects…</p>
        )}

        {signedIn && !done && (
          <>
            <p className="text-muted text-sm mt-1 mb-5">For {email}</p>
            {error && <p className="text-danger text-sm mb-4 bg-danger/10 border border-danger/40 rounded-lg px-3 py-2">{error}</p>}
            <label htmlFor="new-password" className="text-xs text-muted mb-1.5 block">New password</label>
            <PasswordInput wrapperClassName="mb-3" id="new-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} className={inputClass.replace('mb-3 ', '')} />
            <label htmlFor="confirm-password" className="text-xs text-muted mb-1.5 block">Repeat new password</label>
            <PasswordInput wrapperClassName="mb-3" id="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} className={inputClass.replace('mb-3 ', '')} />
            <p className="text-muted text-xs mb-5">Use at least 8 characters with upper- and lowercase letters, a number and a symbol.</p>
            <button type="submit" disabled={loading} className="w-full bg-primary hover:bg-primary/90 text-white rounded-lg py-2.5 text-sm font-medium disabled:opacity-50 transition-colors">
              {loading ? 'Saving...' : 'Save new password'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
