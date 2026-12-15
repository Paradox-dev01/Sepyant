// ============================================================================
// Provider registry — registration, enablement, priorities, validation
// ============================================================================
// Mode enforcement happens HERE, at registration time, so an invalid mix
// (mock provider in production, real provider in frontend-only mode) fails
// loudly at startup instead of silently at request time. Unconfigured
// adapters (missing credentials) are never constructible — adapter factories
// throw — and `configured: true` is re-validated here as a second guard.
// ============================================================================

import { GatewayConfigError } from './errors';
import type {
  Capability,
  GatewayLogger,
  GatewayMode,
  ProviderAdapter,
  ProviderId,
  ProviderModelDescriptor,
  ProviderStatus,
} from './types';

export interface RegisteredProvider {
  adapter: ProviderAdapter;
  enabled: boolean;
  priority: number;
}

export interface RegisterOptions {
  enabled?: boolean;
  priority?: number;
}

export class ProviderRegistry {
  private readonly providers = new Map<ProviderId, RegisteredProvider>();

  constructor(
    private readonly mode: GatewayMode,
    private readonly logger: GatewayLogger
  ) {}

  register(adapter: ProviderAdapter, options?: RegisterOptions): void {
    const d = adapter.descriptor;

    if (!d.configured) {
      throw new GatewayConfigError(
        `Provider "${d.id}" is not configured. Build adapters through their factories, which throw on missing credentials, and only register verified adapters.`
      );
    }
    if (this.providers.has(d.id)) {
      throw new GatewayConfigError(`Provider "${d.id}" is already registered.`);
    }

    // --- Strict mode separation -------------------------------------------
    if (this.mode === 'production' && d.kind === 'mock') {
      throw new GatewayConfigError(
        `Mock provider "${d.id}" cannot be registered in production mode. Frontend-only mocks must never serve production traffic.`
      );
    }
    if (this.mode === 'frontend_only' && d.kind === 'real') {
      throw new GatewayConfigError(
        `Real provider "${d.id}" cannot be registered in frontend_only mode. Switch AI_GATEWAY_MODE to production to use real providers.`
      );
    }

    // --- Descriptor sanity -------------------------------------------------
    if (d.models.length === 0) {
      throw new GatewayConfigError(`Provider "${d.id}" declares no models.`);
    }
    const declared = new Set<Capability>(d.capabilities);
    const union = new Set<Capability>();
    for (const m of d.models) {
      if (m.capabilities.length === 0) {
        throw new GatewayConfigError(`Model "${m.id}" on provider "${d.id}" declares no capabilities.`);
      }
      for (const c of m.capabilities) union.add(c);
    }
    for (const c of union) {
      if (!declared.has(c)) {
        throw new GatewayConfigError(
          `Provider "${d.id}" capabilities missing "${c}" declared by model "${[...d.models].find((m) => m.capabilities.includes(c))?.id ?? '?'}". Provider capabilities must be the union of model capabilities.`
        );
      }
    }
    if (union.size !== declared.size || [...declared].some((c) => !union.has(c))) {
      throw new GatewayConfigError(
        `Provider "${d.id}" declares capabilities it has no model for. Provider capabilities must be the union of model capabilities.`
      );
    }
    if (d.capabilities.includes('streaming') && typeof adapter.stream !== 'function') {
      throw new GatewayConfigError(`Provider "${d.id}" declares the streaming capability but does not implement stream().`);
    }

    const entry: RegisteredProvider = {
      adapter,
      enabled: options?.enabled ?? true,
      priority: options?.priority ?? 100,
    };
    this.providers.set(d.id, entry);
    this.logger.info(`registered provider`, {
      providerId: d.id,
      kind: d.kind,
      mode: this.mode,
      enabled: entry.enabled,
      models: d.models.map((m) => m.id),
    });
  }

  unregister(id: ProviderId): void {
    this.providers.delete(id);
  }

  setEnabled(id: ProviderId, enabled: boolean): void {
    const entry = this.providers.get(id);
    if (!entry) throw new GatewayConfigError(`Provider "${id}" is not registered.`);
    entry.enabled = enabled;
    this.logger.info(`${enabled ? 'enabled' : 'disabled'} provider`, { providerId: id });
  }

  setPriority(id: ProviderId, priority: number): void {
    const entry = this.providers.get(id);
    if (!entry) throw new GatewayConfigError(`Provider "${id}" is not registered.`);
    entry.priority = priority;
  }

  /** Any registered provider, enabled or not (for status/admin). */
  get(id: ProviderId): RegisteredProvider | undefined {
    return this.providers.get(id);
  }

  /** Enabled providers only — the router and engine use this. */
  getEnabled(id: ProviderId): RegisteredProvider | undefined {
    const entry = this.providers.get(id);
    return entry && entry.enabled ? entry : undefined;
  }

  list(): RegisteredProvider[] {
    return [...this.providers.values()];
  }

  findModelDescriptor(providerId: ProviderId, model: string): ProviderModelDescriptor | undefined {
    return this.providers.get(providerId)?.adapter.descriptor.models.find((m) => m.id === model);
  }

  status(): ProviderStatus[] {
    return [...this.providers.values()]
      .map((entry): ProviderStatus => ({
        id: entry.adapter.descriptor.id,
        label: entry.adapter.descriptor.label,
        kind: entry.adapter.descriptor.kind,
        enabled: entry.enabled,
        priority: entry.priority,
        capabilities: [...entry.adapter.descriptor.capabilities],
        models: entry.adapter.descriptor.models.map((m) => ({ id: m.id, capabilities: [...m.capabilities] })),
        health: [], // filled by the gateway (health registry is a separate concern)
      }))
      .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  }
}
