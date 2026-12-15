'use client';

// ============================================================================
// [BACKEND] Database-backed list store with the same shape as useMockStore:
//   const [items, setItems, { loaded, reload }] = useSyncedList<T>('/api/x');
//
// - Loads GET <url> once per page (shared by every component using the same
//   url) and keeps all users of that url in sync.
// - setItems(next | prev => next) updates the screen immediately, then saves
//   the difference: new ids -> POST <url>, changed -> PATCH <url>/<id>,
//   removed -> DELETE <url>/<id>. Then it reloads from the server.
// - If a save fails, a toast explains why and the list is reloaded, so the
//   screen always ends up matching the database.
// Used so existing demo screens can switch to real data with a one-line
// change (see lib/real-data.ts).
// ============================================================================

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { toast } from '@/components/shell/Toast';

type Entry = { items: unknown[]; loaded: boolean; loading: Promise<void> | null; listeners: Set<() => void> };

const stores = new Map<string, Entry>();
const EMPTY: unknown[] = [];

function entry(url: string): Entry {
  let e = stores.get(url);
  if (!e) {
    e = { items: EMPTY, loaded: false, loading: null, listeners: new Set() };
    stores.set(url, e);
  }
  return e;
}

function emit(e: Entry) {
  e.listeners.forEach((l) => l());
}

async function load(url: string, itemsKey: string) {
  const e = entry(url);
  if (e.loading) return e.loading;
  e.loading = (async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not load data from the server.', 'error');
        return;
      }
      e.items = Array.isArray(data[itemsKey]) ? data[itemsKey] : [];
      e.loaded = true;
      emit(e);
    } catch {
      toast('Network error while loading data.', 'error');
    } finally {
      e.loading = null;
    }
  })();
  return e.loading;
}

async function send(method: string, url: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.error || `Request failed (${res.status})`;
  } catch {
    return 'Network error while saving.';
  }
}

export function useSyncedList<T extends { id: string }>(
  url: string,
  options: { enabled?: boolean; itemsKey?: string } = {}
): [T[], (update: T[] | ((prev: T[]) => T[])) => void, { loaded: boolean; reload: () => void }] {
  const enabled = options.enabled !== false;
  const itemsKey = options.itemsKey || 'items';
  const e = entry(url);

  const items = useSyncExternalStore(
    (cb) => {
      e.listeners.add(cb);
      return () => e.listeners.delete(cb);
    },
    () => e.items,
    () => EMPTY
  ) as T[];

  // Refresh from the server every time a screen using this list mounts
  // (e.g. opening the bell or returning to a library page), so new rows
  // created elsewhere (test plans, notifications) always show up.
  useEffect(() => {
    if (enabled) void load(url, itemsKey);
  }, [enabled, url, itemsKey, e]);

  const reload = useCallback(() => {
    e.loaded = false;
    void load(url, itemsKey);
  }, [e, url, itemsKey]);

  const set = useCallback(
    (update: T[] | ((prev: T[]) => T[])) => {
      const prev = e.items as T[];
      const next = typeof update === 'function' ? (update as (p: T[]) => T[])(prev) : update;
      e.items = next;
      emit(e);

      const prevById = new Map(prev.map((i) => [i.id, i]));
      const nextById = new Map(next.map((i) => [i.id, i]));
      const ops: Promise<string | null>[] = [];
      for (const item of next) {
        const old = prevById.get(item.id);
        if (!old) ops.push(send('POST', url, item));
        else if (JSON.stringify(old) !== JSON.stringify(item)) ops.push(send('PATCH', `${url}/${encodeURIComponent(item.id)}`, item));
      }
      for (const item of prev) {
        if (!nextById.has(item.id)) ops.push(send('DELETE', `${url}/${encodeURIComponent(item.id)}`));
      }
      if (ops.length === 0) return;
      void Promise.all(ops).then((errors) => {
        const firstError = errors.find(Boolean);
        if (firstError) toast(firstError, 'error');
        e.loaded = false;
        void load(url, itemsKey);
      });
    },
    [e, url, itemsKey]
  );

  return [enabled ? items : (EMPTY as T[]), set, { loaded: !enabled || e.loaded, reload }];
}
