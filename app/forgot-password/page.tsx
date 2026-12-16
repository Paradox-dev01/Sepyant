'use client';

// ============================================================================
// [AUTH] Forgot password: sends a reset link to the email address. The link
// opens /auth/callback, which signs the user in and sends them on to
// /reset-password to choose a new password.
// Note: until a proper email service is set up, Supabase's built-in email only
// sends a few emails per hour.
// ============================================================================

import { useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';

export default function ForgotPasswordPage() {
  const supabase = DEV_BYPASS ? null : createClient();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return setError('Dev mode: authentication is bypassed.');
    setLoading(true);
    setError('');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });
    setLoading(false);
    if (error) {
      setError(error.message.toLowerCase().includes('rate limit') ? 'Too many emails were sent recently. Please try again later.' : error.message);
      return;
    }
    // same message whether or not the account exists (doesn't reveal accounts)
    setSent(true);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-background to-[var(--sep-bg)] px-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-surface border border-border rounded-xl p-7 shadow-2xl shadow-black/20 dark:shadow-black/40">
        <h1 className="text-xl font-semibold">Reset your password</h1>
        <p className="text-muted text-sm mt-1 mb-5">Enter your account email and we&apos;ll send you a link to choose a new password.</p>

        {error && <p className="text-danger text-sm mb-4 bg-danger/10 border border-danger/40 rounded-lg px-3 py-2">{error}</p>}

        {sent ? (
          <p className="text-sm mb-4 bg-primary/10 border border-primary/40 rounded-lg px-3 py-3">
            If an account exists for <b>{email}</b>, a reset link is on its way. Check your inbox (and spam folder). The link works once.
          </p>
        ) : (
          <>
            <label htmlFor="forgot-email" className="text-xs text-muted mb-1.5 block">Email</label>
            <input
              id="forgot-email"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full mb-5 px-3 py-2.5 rounded-lg bg-background border border-border text-sm focus:outline-none focus:border-primary transition-colors"
            />
            <button type="submit" disabled={loading} className="w-full bg-primary hover:bg-primary/90 text-white rounded-lg py-2.5 text-sm font-medium disabled:opacity-50 transition-colors">
              {loading ? 'Sending...' : 'Send reset link'}
            </button>
          </>
        )}

        <p className="text-muted text-sm mt-5 text-center">
          <Link href="/login" className="text-primary hover:underline">Back to log in</Link>
        </p>
      </form>
    </div>
  );
}
