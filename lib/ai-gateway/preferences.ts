// ============================================================================
// [GATEWAY DASHBOARD WIRING] Dashboard preferences store
// ============================================================================
// Dashboard-level routing preferences (fallback toggle, chain length,
// preferred provider/model). In FRONTEND-ONLY mode these are applied when the
// wiring layer rebuilds the gateway singleton (reordering / trimming the
// chains BEFORE the mock remap, so fallback topology stays real).
//
// In PRODUCTION mode routing is config-as-code (env / programmatic); the
// editor is disabled and these prefs are not applied — reported via the
// settings endpoint as `editable: false`.
//
// Storage: in-memory on globalThis (frontend-only mode must stay independent
// of Supabase and of any database). Settings reset when the dev server
// restarts — same contract as the existing dev-bypass mock store.
// ============================================================================

export interface GatewayPreferences {
  /** When false, every task chain is trimmed to its primary target only. */
  autoFallback: boolean;
  /** Fallback candidates kept per task (0 = primary only). Max 4. */
  maxFallbacks: number;
  /** Optional provider pin: matching targets move to the front of chains. */
  preferredProviderId: string | null;
  /** Optional model pin: takes precedence over the provider pin. */
  preferredModel: string | null;
  /** Provider ids the dashboard toggled off (re-applied after rebuilds). */
  providersDisabled: string[];
}

export const DEFAULT_GATEWAY_PREFERENCES: GatewayPreferences = {
  autoFallback: true,
  maxFallbacks: 2,
  preferredProviderId: null,
  preferredModel: null,
  providersDisabled: [],
};

type GatewayPrefsGlobal = {
  __sepyantGatewayPrefs?: GatewayPreferences;
};

const globalRef = globalThis as unknown as GatewayPrefsGlobal;

export function getGatewayPreferences(): GatewayPreferences {
  if (!globalRef.__sepyantGatewayPrefs) {
    globalRef.__sepyantGatewayPrefs = { ...DEFAULT_GATEWAY_PREFERENCES };
  }
  return globalRef.__sepyantGatewayPrefs;
}

export function setGatewayPreferences(patch: Partial<GatewayPreferences>): GatewayPreferences {
  const current = getGatewayPreferences();
  const next: GatewayPreferences = {
    autoFallback: typeof patch.autoFallback === 'boolean' ? patch.autoFallback : current.autoFallback,
    maxFallbacks:
      typeof patch.maxFallbacks === 'number' && Number.isFinite(patch.maxFallbacks)
        ? Math.max(0, Math.min(4, Math.floor(patch.maxFallbacks)))
        : current.maxFallbacks,
    preferredProviderId:
      patch.preferredProviderId === undefined ? current.preferredProviderId : patch.preferredProviderId,
    preferredModel: patch.preferredModel === undefined ? current.preferredModel : patch.preferredModel,
    providersDisabled: Array.isArray(patch.providersDisabled)
      ? [...new Set(patch.providersDisabled.filter((id) => typeof id === 'string' && id.length > 0))]
      : current.providersDisabled,
  };
  globalRef.__sepyantGatewayPrefs = next;
  return next;
}
