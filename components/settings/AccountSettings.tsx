'use client';

// ============================================================================
// [SETTINGS · ACCOUNT] The signed-in user's own account:
//   profile (display name, photo), email change, password change / set,
//   two-factor sign-in, download my data, sign out of all devices,
//   delete account.
// Display name and deletion go through /api/account; email and password use
// supabase.auth in the browser (Supabase sends the confirmation emails).
// ============================================================================

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Download, KeyRound, LogOut, Mail, ShieldCheck, Trash2, User } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { Avatar, Button, Field, Modal, inputStyle } from '@/components/shell/bits';
import { reloadMyProfile } from '@/lib/my-profile';
import { toast } from '@/components/shell/Toast';
import PasswordInput from '@/components/auth/PasswordInput';

type Account = {
  userId: string;
  email: string;
  avatarUrl: string | null;
  newEmail: string | null;
  fullName: string;
  providers: string[];
  createdAt: string;
  blockers: { id: string; name: string; members: number }[];
};

function PageHeader({ title, sub }: { title: string; sub: string }) {
  return (
    <header style={{ marginBottom: 22 }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: C.fg, margin: 0, letterSpacing: '-0.02em' }}>{title}</h1>
      <p style={{ fontSize: 13, color: C.fgMuted, margin: '4px 0 0' }}>{sub}</p>
    </header>
  );
}

function Section({ icon, title, sub, children, danger }: { icon: React.ReactNode; title: string; sub: string; children: React.ReactNode; danger?: boolean }) {
  return (
    <section style={{ background: C.surface, border: `1px solid ${danger ? alpha(C.danger, 35) : C.border}`, borderRadius: 12, padding: '16px 18px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 14 }}>
        <span style={{ width: 28, height: 28, borderRadius: 7, background: alpha(danger ? C.danger : C.accent, 9), color: danger ? C.danger : C.accent, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{icon}</span>
        <div>
          <div style={{ fontSize: 14, fontWeight: 650, color: danger ? C.danger : C.fg }}>{title}</div>
          <div style={{ fontSize: 12, color: C.fgMuted, marginTop: 2, lineHeight: 1.5 }}>{sub}</div>
        </div>
      </div>
      {children}
    </section>
  );
}

const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const PHOTO_MAX = 2 * 1024 * 1024;

const PASSWORD_HINT = 'At least 8 characters with upper- and lowercase letters, a number and a symbol.';

export default function AccountSettings({ userEmail }: { userEmail: string }) {
  const router = useRouter();
  const [account, setAccount] = useState<Account | null>(null);
  const [loadError, setLoadError] = useState('');

  // profile
  const [name, setName] = useState('');
  const [savingName, setSavingName] = useState(false);
  // email
  const [newEmail, setNewEmail] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  // password
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [repeatPw, setRepeatPw] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState('');
  // photo
  const [photoBusy, setPhotoBusy] = useState(false);
  // two-factor
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null); // verified factor
  const [mfaLoaded, setMfaLoaded] = useState(false);
  const [enroll, setEnroll] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState('');
  // sessions + delete
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error || 'Could not load your account.');
        return;
      }
      setAccount(data);
      setName(data.fullName || '');
    } catch {
      setLoadError('Network error while loading your account.');
    }
  }, []);

  const loadMfa = useCallback(async () => {
    const { data, error } = await createClient().auth.mfa.listFactors();
    if (!error) setMfaFactorId(data.totp.find((f) => f.status === 'verified')?.id || null);
    setMfaLoaded(true);
  }, []);
  useEffect(() => {
    if (!DEV_BYPASS) void loadMfa();
  }, [loadMfa]);

  // message passed on by /auth/callback (e.g. half-confirmed email change)
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (DEV_BYPASS) return;
    void load();
    const n = new URLSearchParams(window.location.search).get('notice');
    if (n) {
      setNotice(n);
      window.history.replaceState({}, '', '/settings/account');
    }
  }, [load]);

  if (DEV_BYPASS) {
    return (
      <div style={{ maxWidth: 760 }}>
        <PageHeader title="Account" sub="Profile, email, password and account deletion" />
        <p style={{ fontSize: 13, color: C.fgMuted }}>Account settings need a real sign-in — they are not available in dev bypass mode ({userEmail}).</p>
      </div>
    );
  }

  const hasPassword = account?.providers.includes('email') ?? false;
  const viaGoogle = account?.providers.includes('google') ?? false;

  async function saveName() {
    if (!name.trim() || savingName) return;
    setSavingName(true);
    try {
      const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fullName: name }) });
      const data = await res.json();
      if (!res.ok) toast(data.error || 'Could not save your name.', 'error');
      else {
        toast('Display name saved', 'success');
        setAccount((a) => (a ? { ...a, fullName: data.fullName } : a));
        void reloadMyProfile();
        router.refresh();
      }
    } catch {
      toast('Network error while saving.', 'error');
    } finally {
      setSavingName(false);
    }
  }

  async function changeEmail() {
    const email = newEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Enter a valid email address.', 'error');
    if (email === account?.email.toLowerCase()) return toast('That is already your email address.', 'error');
    setSavingEmail(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser(
      { email },
      { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent('/settings/account')}` }
    );
    setSavingEmail(false);
    if (error) return toast(error.message, 'error');
    setNewEmail('');
    toast('Check your inbox: confirm the change from the email we sent.', 'success');
    void load();
  }

  async function changePassword() {
    setPwError('');
    if (newPw.length < 8) return setPwError('The new password must be at least 8 characters.');
    if (newPw !== repeatPw) return setPwError('The two new passwords do not match.');
    setSavingPw(true);
    const supabase = createClient();
    if (hasPassword) {
      // confirm it is really the account owner typing
      const { error: checkError } = await supabase.auth.signInWithPassword({ email: account!.email, password: currentPw });
      if (checkError) {
        setSavingPw(false);
        return setPwError('Your current password is not correct.');
      }
    }
    const { error } = await supabase.auth.updateUser({ password: newPw });
    setSavingPw(false);
    if (error) {
      const msg = /reauth/i.test(error.message) ? 'For your security, sign out and sign in again, then change your password.' : error.message;
      return setPwError(msg);
    }
    setCurrentPw('');
    setNewPw('');
    setRepeatPw('');
    toast(hasPassword ? 'Password changed' : 'Password set — you can now also sign in with your email', 'success');
    void load();
  }

  async function signOutEverywhere() {
    if (!window.confirm('Sign out of Sepyant on every device and browser, including this one?')) return;
    setSigningOutAll(true);
    const supabase = createClient();
    await supabase.auth.signOut({ scope: 'global' });
    router.push('/login');
    router.refresh();
  }

  async function uploadPhoto(file: File) {
    if (!account) return;
    if (!PHOTO_TYPES.includes(file.type)) return toast('Use a PNG, JPG, WebP or GIF image.', 'error');
    if (file.size > PHOTO_MAX) return toast('The photo must be 2 MB or smaller.', 'error');
    setPhotoBusy(true);
    const supabase = createClient();
    const ext = file.type.split('/')[1].replace('jpeg', 'jpg');
    const path = `${account.userId}/avatar-${Date.now()}.${ext}`;
    const { error: upError } = await supabase.storage.from('avatars').upload(path, file, { contentType: file.type, upsert: false });
    if (upError) {
      setPhotoBusy(false);
      return toast(`Upload failed: ${upError.message}`, 'error');
    }
    const url = supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
    const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatarUrl: url }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setPhotoBusy(false);
      return toast(data.error || 'Could not save the photo.', 'error');
    }
    // tidy up older photos in the user's folder
    const { data: old } = await supabase.storage.from('avatars').list(account.userId);
    const stale = (old || []).map((f) => `${account.userId}/${f.name}`).filter((p) => p !== path);
    if (stale.length) await supabase.storage.from('avatars').remove(stale);
    setAccount((a) => (a ? { ...a, avatarUrl: url } : a));
    setPhotoBusy(false);
    toast('Profile photo updated', 'success');
    void reloadMyProfile();
  }

  async function removePhoto() {
    if (!window.confirm('Remove your profile photo?')) return;
    setPhotoBusy(true);
    const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatarUrl: null }) });
    setPhotoBusy(false);
    if (!res.ok) return toast('Could not remove the photo.', 'error');
    setAccount((a) => (a ? { ...a, avatarUrl: null } : a));
    toast('Profile photo removed', 'info');
    void reloadMyProfile();
  }

  async function startMfa() {
    setMfaError('');
    setMfaBusy(true);
    const supabase = createClient();
    // clear an earlier, unfinished setup first
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all || []) {
      if (f.factor_type === 'totp' && f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' });
    setMfaBusy(false);
    if (error) return setMfaError(error.message);
    setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    setMfaCode('');
  }

  async function confirmMfa() {
    if (!enroll) return;
    setMfaError('');
    setMfaBusy(true);
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId: enroll.factorId, code: mfaCode.trim() });
    setMfaBusy(false);
    if (error) return setMfaError(/invalid|expired/i.test(error.message) ? 'That code is not valid. Try the newest code in the app.' : error.message);
    setEnroll(null);
    setMfaCode('');
    toast('Two-factor sign-in is on', 'success');
    void loadMfa();
  }

  async function cancelMfa() {
    if (enroll) await createClient().auth.mfa.unenroll({ factorId: enroll.factorId });
    setEnroll(null);
    setMfaError('');
  }

  async function turnOffMfa() {
    if (!mfaFactorId || !window.confirm('Turn off two-factor sign-in? Your account will be protected by your password only.')) return;
    setMfaBusy(true);
    const supabase = createClient();
    const { error } = await supabase.auth.mfa.unenroll({ factorId: mfaFactorId });
    setMfaBusy(false);
    if (error) return toast(error.message, 'error');
    await supabase.auth.refreshSession();
    toast('Two-factor sign-in is off', 'info');
    void loadMfa();
  }

  async function deleteAccount() {
    setDeleteError('');
    setDeleting(true);
    try {
      const res = await fetch('/api/account', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: confirmText }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(data.error || 'Could not delete the account.');
        setDeleting(false);
        return;
      }
      await createClient().auth.signOut().catch(() => {});
      window.location.href = '/login?deleted=1';
    } catch {
      setDeleteError('Network error while deleting.');
      setDeleting(false);
    }
  }

  const hint: React.CSSProperties = { fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5, margin: '0 0 12px' };
  const row: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 760 }}>
      <PageHeader title="Account" sub="Profile, sign-in security, your data and account deletion" />

      {notice && (
        <div role="status" style={{ fontSize: 12.5, color: C.fg, background: alpha(C.accent, 8), border: `1px solid ${alpha(C.accent, 30)}`, borderRadius: 8, padding: '10px 12px' }}>
          {notice}
        </div>
      )}
      {loadError && <div role="alert" style={{ fontSize: 12.5, color: C.danger }}>{loadError}</div>}
      {!account && !loadError && <div style={{ fontSize: 12.5, color: C.fgMuted }}>Loading your account…</div>}

      {account && (
        <>
          {/* ---------------------------------------------------- profile */}
          <Section icon={<User size={14} />} title="Profile" sub="Your name is shown to teammates in member lists and invites.">
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14, flexWrap: 'wrap' }}>
              <Avatar name={account.fullName || account.email} size={56} src={account.avatarUrl} />
              <label style={{ display: 'inline-flex' }}>
                <input
                  type="file"
                  accept={PHOTO_TYPES.join(',')}
                  hidden
                  disabled={photoBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadPhoto(f);
                    e.target.value = '';
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 7, border: `1px solid ${C.border}`, background: C.surface2, color: C.fg, cursor: photoBusy ? 'default' : 'pointer', opacity: photoBusy ? 0.6 : 1 }}>
                  {photoBusy ? 'Saving…' : account.avatarUrl ? 'Change photo' : 'Upload photo'}
                </span>
              </label>
              {account.avatarUrl && (
                <Button small onClick={() => void removePhoto()} disabled={photoBusy}>Remove</Button>
              )}
              <span style={{ fontSize: 11, color: C.fgMuted }}>PNG, JPG, WebP or GIF, up to 2 MB.</span>
            </div>
            <Field label="Display name">
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Your name" style={inputStyle} onKeyDown={(e) => e.key === 'Enter' && void saveName()} />
            </Field>
            <div style={row}>
              <Button variant="primary" small onClick={() => void saveName()} disabled={savingName || !name.trim() || name.trim() === account.fullName}>
                {savingName ? 'Saving…' : 'Save name'}
              </Button>
              <span style={{ fontSize: 11.5, color: C.fgMuted }}>
                Signed in with {account.providers.map((p) => (p === 'email' ? 'email and password' : p === 'google' ? 'Google' : p)).join(' + ') || 'email'} · member since {new Date(account.createdAt).toLocaleDateString()}
              </span>
            </div>
          </Section>

          {/* ------------------------------------------------------ email */}
          <Section icon={<Mail size={14} />} title="Email address" sub={`Current: ${account.email}`}>
            {account.newEmail && (
              <p style={{ ...hint, color: C.warning }}>
                Waiting for confirmation of <strong>{account.newEmail}</strong>. Open the links we emailed you; until then you keep signing in with {account.email}.
              </p>
            )}
            <p style={hint}>
              We email a confirmation link (to your current and your new address). The change happens only after you confirm.
              {viaGoogle && ' Google sign-in keeps working with your Google account.'}
            </p>
            <div style={row}>
              <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="new@example.com" aria-label="New email address" style={{ ...inputStyle, maxWidth: 320 }} onKeyDown={(e) => e.key === 'Enter' && void changeEmail()} />
              <Button small onClick={() => void changeEmail()} disabled={savingEmail || !newEmail.trim()}>
                {savingEmail ? 'Sending…' : 'Change email'}
              </Button>
            </div>
          </Section>

          {/* --------------------------------------------------- password */}
          <Section
            icon={<ShieldCheck size={14} />}
            title={hasPassword ? 'Password' : 'Set a password'}
            sub={hasPassword ? 'Change the password you use to sign in with your email.' : 'You sign in with Google. Set a password to also sign in with your email address.'}
          >
            {hasPassword && (
              <Field label="Current password">
                <PasswordInput value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" style={inputStyle} />
              </Field>
            )}
            <Field label="New password">
              <PasswordInput value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" style={inputStyle} />
            </Field>
            <Field label="Repeat new password">
              <PasswordInput value={repeatPw} onChange={(e) => setRepeatPw(e.target.value)} autoComplete="new-password" style={inputStyle} />
            </Field>
            <p style={hint}>{PASSWORD_HINT}</p>
            {pwError && <p role="alert" style={{ ...hint, color: C.danger }}>{pwError}</p>}
            <div style={row}>
              <Button variant="primary" small onClick={() => void changePassword()} disabled={savingPw || !newPw || !repeatPw || (hasPassword && !currentPw)}>
                {savingPw ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
              </Button>
              {hasPassword && (
                <button type="button" onClick={() => router.push('/forgot-password')} style={{ background: 'none', border: 'none', color: C.accent, fontSize: 12, cursor: 'pointer', padding: 0 }}>
                  Forgot your current password?
                </button>
              )}
            </div>
          </Section>

          {/* ------------------------------------------------- two-factor */}
          <Section
            icon={<KeyRound size={14} />}
            title="Two-factor sign-in"
            sub="Optional. When it is on, signing in also asks for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…)."
          >
            {!mfaLoaded ? (
              <p style={hint}>Checking…</p>
            ) : mfaFactorId ? (
              <div style={row}>
                <span style={{ fontSize: 12, fontWeight: 600, color: C.success, border: `1px solid ${alpha(C.success, 40)}`, borderRadius: 999, padding: '2px 10px' }}>On</span>
                <Button small onClick={() => void turnOffMfa()} disabled={mfaBusy}>Turn off</Button>
              </div>
            ) : enroll ? (
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- QR code is an inline SVG data URL from Supabase */}
                <img src={enroll.qr} alt="QR code to scan with your authenticator app" width={168} height={168} style={{ background: '#fff', borderRadius: 8, padding: 6 }} />
                <div style={{ flex: 1, minWidth: 220 }}>
                  <p style={hint}>1. Scan this QR code with your authenticator app. Can&apos;t scan? Enter this key instead:</p>
                  <code style={{ display: 'block', fontSize: 12, wordBreak: 'break-all', background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px 8px', marginBottom: 12 }}>{enroll.secret}</code>
                  <p style={hint}>2. Enter the 6-digit code the app shows:</p>
                  <div style={row}>
                    <input
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      aria-label="Code from your authenticator app"
                      style={{ ...inputStyle, maxWidth: 140, letterSpacing: '0.3em', textAlign: 'center' }}
                      onKeyDown={(e) => e.key === 'Enter' && mfaCode.length === 6 && void confirmMfa()}
                    />
                    <Button variant="primary" small onClick={() => void confirmMfa()} disabled={mfaBusy || mfaCode.length !== 6}>
                      {mfaBusy ? 'Checking…' : 'Turn on'}
                    </Button>
                    <Button small onClick={() => void cancelMfa()} disabled={mfaBusy}>Cancel</Button>
                  </div>
                </div>
              </div>
            ) : (
              <Button small onClick={() => void startMfa()} disabled={mfaBusy}>
                {mfaBusy ? 'Preparing…' : 'Set up two-factor sign-in'}
              </Button>
            )}
            {mfaError && <p role="alert" style={{ ...hint, color: C.danger, marginTop: 10 }}>{mfaError}</p>}
          </Section>

          {/* ------------------------------------------------ your data */}
          <Section icon={<Download size={14} />} title="Download my data" sub="One JSON file with your profile, workspaces, the projects you own (requirements, test plans, cases, file names, links), your documents, chats and notifications.">
            <a
              href="/api/account/export"
              download
              style={{ display: 'inline-flex', fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 7, border: `1px solid ${C.border}`, background: C.surface2, color: C.fg, textDecoration: 'none' }}
            >
              Download my data
            </a>
          </Section>

          {/* --------------------------------------------------- sessions */}
          <Section icon={<LogOut size={14} />} title="Sessions" sub="Signed in somewhere you no longer use, or lost a device? End every session at once.">
            <Button small onClick={() => void signOutEverywhere()} disabled={signingOutAll}>
              {signingOutAll ? 'Signing out…' : 'Sign out of all devices'}
            </Button>
          </Section>

          {/* ------------------------------------------------ danger zone */}
          <Section icon={<Trash2 size={14} />} title="Delete account" sub="Permanently deletes your account, your personal workspace and its projects, your chats and notifications. This cannot be undone." danger>
            {account.blockers.length > 0 ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: alpha(C.warning, 7), border: `1px solid ${alpha(C.warning, 30)}`, borderRadius: 8, padding: '10px 12px' }}>
                <AlertTriangle size={14} color={C.warning} style={{ flexShrink: 0, marginTop: 1 }} />
                <div style={{ fontSize: 12, color: C.fg, lineHeight: 1.55 }}>
                  You own {account.blockers.map((b) => `“${b.name}” (${b.members} other member${b.members === 1 ? '' : 's'})`).join(', ')}. Transfer ownership to a teammate or delete the workspace on the{' '}
                  <button type="button" onClick={() => router.push('/team')} style={{ background: 'none', border: 'none', color: C.accent, cursor: 'pointer', padding: 0, fontSize: 12 }}>
                    Team page
                  </button>{' '}
                  first.
                </div>
              </div>
            ) : (
              <>
                <p style={hint}>
                  Projects you created inside other people&apos;s team workspaces are kept and handed to that team&apos;s owner. Projects in your personal workspace are deleted, also for anyone you shared them with.
                </p>
                <Button variant="danger" small onClick={() => { setConfirmText(''); setDeleteError(''); setDeleteOpen(true); }}>
                  Delete my account…
                </Button>
              </>
            )}
          </Section>
        </>
      )}

      {deleteOpen && account && (
        <Modal title="Delete your account?" onClose={() => !deleting && setDeleteOpen(false)}>
          <p style={{ fontSize: 12.5, color: C.fg, lineHeight: 1.6, margin: '0 0 12px' }}>
            This permanently deletes your account and your personal workspace with its projects and files. You will be signed out. This cannot be undone.
          </p>
          <Field label={`Type ${account.email} to confirm`}>
            <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" style={inputStyle} aria-label="Type your email to confirm" />
          </Field>
          {deleteError && <p role="alert" style={{ fontSize: 12, color: C.danger, margin: '0 0 10px' }}>{deleteError}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button small onClick={() => setDeleteOpen(false)} disabled={deleting}>Cancel</Button>
            <Button variant="danger" small onClick={() => void deleteAccount()} disabled={deleting || confirmText.trim().toLowerCase() !== account.email.toLowerCase()}>
              {deleting ? 'Deleting…' : 'Delete account permanently'}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
