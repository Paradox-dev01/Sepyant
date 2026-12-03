// ============================================================================
// [GATEWAY DASHBOARD WIRING] Client-safe response contracts
// ============================================================================
// Pure type definitions shared by the /api/gateway/* routes and the dashboard
// UI. Client components import ONLY this file (types are erased at compile
// time), so no server-only gateway code can leak into the client bundle.
// ============================================================================

import type {
  GatewayConfigReport,
  GatewayMode,
  GatewayStatusReport,
  UsageEntry,
  UsageSummary,
} from '@/lib/gateway-core';
import type { GatewayPreferences } from './preferences';

// ---------------------------------------------------------------------------
// Shared options snapshot (embedded in the dashboard snapshot)
// ---------------------------------------------------------------------------

export interface GatewayOptionsSnapshot {
  maxPromptChars: number;
  maxSystemPromptChars: number;
  maxImageBase64Chars: number;
  rateLimitPerMinute: number;
  rateLimitBurst: number;
}

// --- GET /api/gateway/dashboard (consolidated snapshot for the whole UI) -----

export interface DashboardSnapshotResponse {
  ok: boolean;
  mode: GatewayMode;
  /** True when the gateway runs the mock provider (frontend-only mode). */
  mock: boolean;
  /** Non-null when the gateway could not be constructed (production without configuration). */
  problem: string | null;
  status: GatewayStatusReport | null;
  config: GatewayConfigReport | null;
  options: GatewayOptionsSnapshot | null;
  usage: UsageSummary | null;
  /** Attempt records with the tracker's insertion sequence attached. */
  entries: (UsageEntry & { seq: number })[];
  totalEntries: number;
  prefs: GatewayPreferences;
  /** False in production mode — routing is config-as-code there. */
  editable: boolean;
}

// --- GET/POST /api/gateway/settings ---------------------------------------------------

export interface GatewaySettingsPostBody {
  autoFallback?: boolean;
  maxFallbacks?: number;
  preferredProviderId?: string | null;
  preferredModel?: string | null;
  /** providerId -> desired enabled state (applied via the gateway registry). */
  providerEnabled?: Record<string, boolean>;
}

export interface GatewaySettingsResponse {
  ok: boolean;
  mode: GatewayMode;
  mock: boolean;
  editable: boolean;
  prefs: GatewayPreferences;
  /** Set when the POST was rejected (e.g. production mode is config-as-code). */
  message?: string;
}

// --- POST /api/gateway/demo ------------------------------------------------------------

export interface DemoRequestOutcome {
  requestId: string;
  taskType: string;
  outcome: 'success' | 'error';
  providerId: string | null;
  model: string | null;
  fallbackUsed: boolean;
  degraded: boolean;
  attempts: number;
  tokensUsed: number;
  latencyMs: number;
}

export interface GatewayDemoResponse {
  ok: boolean;
  mode: GatewayMode;
  mock: boolean;
  generated: number;
  results: DemoRequestOutcome[];
  message?: string;
}
