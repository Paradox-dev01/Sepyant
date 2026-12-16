'use client';

// [ACCOUNT] The signed-in user's name + photo for the sidebar and menus.
// One shared fetch of /api/account per page load; Settings → Account calls
// reloadMyProfile() after a change so every place updates at once.

import { useEffect, useSyncExternalStore } from 'react';
import { DEV_BYPASS } from '@/lib/dev-bypass';

export type MyProfile = { fullName: string; avatarUrl: string | null };

let current: MyProfile | null = null;
let loading = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export async function reloadMyProfile(): Promise<void> {
  if (DEV_BYPASS) return;
  loading = true;
  try {
    const res = await fetch('/api/account', { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      current = { fullName: d.fullName || '', avatarUrl: d.avatarUrl || null };
      emit();
    }
  } catch {
    // keep the previous value
  } finally {
    loading = false;
  }
}

export function useMyProfile(): MyProfile | null {
  const value = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => null
  );
  useEffect(() => {
    if (!current && !loading) void reloadMyProfile();
  }, []);
  return value;
}
