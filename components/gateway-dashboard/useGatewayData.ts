'use client';

// ============================================================================
// [GATEWAY DASHBOARD UI] Data hook
// ============================================================================
// The ONLY data path between the dashboard UI and the gateway: JSON calls to
// /api/gateway/*. The UI holds no gateway logic — it renders the snapshot and
// posts user intents (preferences, provider enablement, demo traffic).
// ============================================================================

import { useCallback, useEffect, useState } from 'react';
import type {
  DashboardSnapshotResponse,
  GatewayDemoResponse,
  GatewaySettingsPostBody,
  GatewaySettingsResponse,
} from '@/lib/ai-gateway/client-types';

export interface GatewayData {
  snapshot: DashboardSnapshotResponse | null;
  loading: boolean;
  error: string | null;
  refreshing: boolean;
  demoRunning: boolean;
  savingPrefs: boolean;
  refresh: () => Promise<void>;
  savePrefs: (body: GatewaySettingsPostBody) => Promise<GatewaySettingsResponse | null>;
  runDemo: (count?: number) => Promise<GatewayDemoResponse | null>;
}

export function useGatewayData(): GatewayData {
  const [snapshot, setSnapshot] = useState<DashboardSnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/gateway/dashboard', { cache: 'no-store' });
      const json = (await res.json()) as DashboardSnapshotResponse & { error?: string };
      if (!res.ok) {
        setError(json.error || `Gateway API returned ${res.status}`);
      } else {
        setSnapshot(json);
        setError(null);
      }
    } catch {
      setError('Could not reach /api/gateway/dashboard');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const savePrefs = useCallback(
    async (body: GatewaySettingsPostBody): Promise<GatewaySettingsResponse | null> => {
      setSavingPrefs(true);
      try {
        const res = await fetch('/api/gateway/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as GatewaySettingsResponse;
        await refresh();
        return json;
      } catch {
        setError('Could not save gateway settings');
        return null;
      } finally {
        setSavingPrefs(false);
      }
    },
    [refresh]
  );

  const runDemo = useCallback(
    async (count = 6): Promise<GatewayDemoResponse | null> => {
      setDemoRunning(true);
      try {
        const res = await fetch('/api/gateway/demo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ count }),
        });
        const json = (await res.json()) as GatewayDemoResponse;
        await refresh();
        return json;
      } catch {
        setError('Could not run demo traffic');
        return null;
      } finally {
        setDemoRunning(false);
      }
    },
    [refresh]
  );

  return { snapshot, loading, error, refreshing, demoRunning, savingPrefs, refresh, savePrefs, runDemo };
}
