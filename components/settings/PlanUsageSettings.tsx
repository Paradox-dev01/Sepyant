'use client';

// ============================================================================
// [SETTINGS · PLAN & USAGE]
// ============================================================================
// Minimal SaaS-style subscription surface. The current Free plan is stated
// prominently with only its genuinely configured facts; the paid tiers
// (Pro / Max / Ultra) carry no invented entitlements, so unavailable values
// read as one concise caption + em dashes instead of repeated "To be
// configured" rows. The detailed comparison lives behind the "Compare Plan
// Features" disclosure. Upgrade actions stay disabled — no billing system is
// connected, so nothing pretends to start a purchase. Usage figures come from
// the REAL gateway tracker; anything it does not track says so plainly.
// ============================================================================

import { Fragment, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, ChevronRight, Coins, CreditCard } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { useGatewayData } from '@/components/gateway-dashboard/useGatewayData';
import { fmtPct } from '@/components/gateway-dashboard/ui';
import type { UsageSlice } from '@/lib/gateway-core';

// --------------------------------------------------------------- plan data

// The Free plan's genuinely configured facts. The 10 MB figure is the real
// client-side upload limit (ResourcesDrawer); the unmetered / no-limit
// values reflect that no plan metering exists yet. Paid tiers have nothing
// configured — no prices, allowances, model lists or limits are invented.
interface FeatureGroup {
  group: string;
  rows: { label: string; free: string; notConfigured?: boolean }[];
}

const FEATURE_GROUPS: FeatureGroup[] = [
  {
    group: 'AI usage and token allowance',
    rows: [
      { label: 'Monthly AI usage', free: 'Unmetered — no plan limits configured' },
      { label: 'Token allowance', free: 'Not enforced' },
    ],
  },
  {
    group: 'Available models and advanced model access',
    rows: [
      { label: 'Available models', free: 'All configured providers (BYOK)' },
      { label: 'Advanced model access', free: 'Not configured', notConfigured: true },
    ],
  },
  {
    group: 'Test case and test plan generation',
    rows: [
      { label: 'Test case generation limits', free: 'No limit enforced' },
      { label: 'Test plan generation limits', free: 'No limit enforced' },
    ],
  },
  {
    group: 'Automation script generation',
    rows: [{ label: 'Automation script generation', free: 'Included — local template generation' }],
  },
  {
    group: 'File upload limits and maximum file size',
    rows: [
      { label: 'File upload limits', free: '10 MB per file (current limit)' },
      { label: 'Maximum file size', free: '10 MB per file (current limit)' },
    ],
  },
  {
    group: 'Project and conversation limits',
    rows: [
      { label: 'Project limits', free: 'No limit enforced' },
      { label: 'Conversation limits', free: 'No limit enforced' },
    ],
  },
  {
    group: 'Priority and rate limits',
    rows: [{ label: 'Priority / rate limits', free: 'Not configured', notConfigured: true }],
  },
];

// Short highlights for the Free card — a subset of the real facts above.
const FREE_HIGHLIGHTS = [
  'Unmetered AI usage',
  'All configured providers (BYOK)',
  'Test plans, test cases and scripts included',
  '10 MB per file uploads',
];

// 4-up plan grid; collapses to one column under ~900px. The overflow-x
// wrapper is the safety net between 900px and the width where all four
// 220px columns fit, so the page itself never overflows. The hero splits
// into identity + facts on desktop and stacks on mobile.
const PLAN_GRID_CSS = `
.pu-plans-grid { display: grid; grid-template-columns: repeat(4, minmax(220px, 1fr)); gap: 14px; }
.pu-plans-grid > div { min-width: 0; }
.pu-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.45fr); gap: 26px; align-items: start; }
.pu-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
@media (max-width: 900px) {
  .pu-plans-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .pu-hero { grid-template-columns: minmax(0, 1fr); }
  .pu-facts { grid-template-columns: minmax(0, 1fr); }
}
`;

// ------------------------------------------------------------------ pieces

function StatusChip({ tone, children }: { tone: 'success' | 'muted'; children: React.ReactNode }) {
  return (
    <span
      style={{
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        color: tone === 'success' ? C.success : C.fgMuted,
        background: tone === 'success' ? alpha(C.success, 9) : C.surface2,
        border: `1px solid ${tone === 'success' ? alpha(C.success, 30) : C.border}`,
        padding: '2px 8px',
        borderRadius: 999,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

// Prominent current-plan identity: the tier name, a small "Current plan"
// indicator, and only the facts that genuinely exist today.
function CurrentPlanHero() {
  const facts = [
    { label: 'AI usage', value: 'Unmetered' },
    { label: 'Models', value: 'All configured providers (BYOK)' },
    { label: 'Generations', value: 'Test plans, test cases and automation scripts' },
    { label: 'File uploads', value: '10 MB per file' },
    { label: 'Projects & conversations', value: 'No enforced limits' },
    { label: 'Rate limits & priority', value: 'Not configured', muted: true },
  ];

  return (
    <section aria-labelledby="current-plan-heading">
      <div
        style={{
          background: alpha(C.accent, 5),
          border: `1px solid ${alpha(C.accent, 32)}`,
          borderRadius: 12,
          padding: '20px 22px',
        }}
      >
        <div className="pu-hero">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span id="current-plan-heading" style={{ fontSize: 24, fontWeight: 700, color: C.fg, letterSpacing: '-0.02em' }}>
                Free
              </span>
              <StatusChip tone="success">Current plan</StatusChip>
            </div>
            <div style={{ fontSize: 12.5, color: C.fgMuted, lineHeight: 1.6 }}>
              Everything SEPYANT offers today. This workspace has no billing or metered limits attached.
            </div>
          </div>

          <div className="pu-facts">
            {facts.map((f) => (
              <div key={f.label} style={{ display: 'flex', alignItems: 'flex-start', gap: 7, minWidth: 0 }}>
                {f.muted ? null : (
                  <Check size={13} style={{ color: C.success, flexShrink: 0, marginTop: 2 }} aria-hidden />
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10.5, fontWeight: 600, color: C.fgMuted, letterSpacing: '0.03em' }}>{f.label}</div>
                  <div style={{ fontSize: 12, fontWeight: f.muted ? 500 : 600, color: f.muted ? C.fgMuted : C.fg, lineHeight: 1.4 }}>
                    {f.value}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// Compact tier card: name, status, one-line description, either a few real
// highlights (Free) or a single honest line (paid tiers), and an action area
// that never pretends a subscription can start.
function PlanCard({
  tier,
  chip,
  chipTone,
  description,
  highlights,
  footnote,
  action,
}: {
  tier: string;
  chip: string;
  chipTone: 'success' | 'muted';
  description: string;
  highlights?: string[];
  footnote?: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '16px 16px 16px',
        background: C.surface,
        border: `1px solid ${C.border}`,
        borderRadius: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: C.fg }}>{tier}</span>
        <StatusChip tone={chipTone}>{chip}</StatusChip>
      </div>
      <div style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.55, minHeight: 34 }}>{description}</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
        {highlights ? (
          highlights.map((h) => (
            <div key={h} style={{ display: 'flex', alignItems: 'flex-start', gap: 7 }}>
              <Check size={12} style={{ color: C.success, flexShrink: 0, marginTop: 2 }} aria-hidden />
              <span style={{ fontSize: 11.5, color: C.fg, lineHeight: 1.5 }}>{h}</span>
            </div>
          ))
        ) : (
          <span style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>
            Entitlements will be announced once billing is connected.
          </span>
        )}
      </div>

      {action ?? (footnote ? <div style={{ fontSize: 10.5, color: C.fgDim, marginTop: 'auto' }}>{footnote}</div> : null)}
    </div>
  );
}

// Slim honest banner: subscriptions and payments are not available yet.
function BillingBanner() {
  return (
    <div
      role="note"
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        background: C.surface2,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        padding: '11px 14px',
      }}
    >
      <CreditCard size={15} style={{ color: C.fgMuted, flexShrink: 0, marginTop: 1 }} aria-hidden />
      <div style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.55 }}>
        <span style={{ fontWeight: 700, color: C.fg }}>Subscriptions and payments are not yet available.</span>{' '}
        Upgrade actions stay disabled until billing is connected — nothing is charged today.
      </div>
    </div>
  );
}

// Collapsible detailed comparison. One caption explains the em dashes once,
// so no "To be configured" text is repeated across cells.
function ComparePlanFeatures() {
  const [open, setOpen] = useState(false);

  return (
    <section aria-labelledby="compare-heading" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          background: C.surface,
          border: `1px solid ${C.border}`,
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            padding: '15px 20px',
            textAlign: 'left',
          }}
        >
          <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 1 }}>
            <span id="compare-heading" style={{ fontSize: 14, fontWeight: 700, color: C.fg }}>
              Compare plan features
            </span>
            <span style={{ fontSize: 11.5, color: C.fgMuted }}>Full limits, allowances and generation details for all four tiers</span>
          </span>
          <ChevronDown size={16} style={{ color: C.fgMuted, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 140ms ease', flexShrink: 0 }} aria-hidden />
        </button>

        {open ? (
          <div className="sb-expand" style={{ padding: '0 20px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.55 }}>
              The Free column reflects what is actually configured today. Paid-tier entitlements are not configured yet — their values appear here once
              billing is connected.
            </div>

            <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
              <table className="pu-compare" style={{ width: '100%', minWidth: 660, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {['Feature', 'Free', 'Pro', 'Max', 'Ultra'].map((h, i) => (
                      <th
                        key={h}
                        scope="col"
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          letterSpacing: '0.06em',
                          textTransform: 'uppercase',
                          color: i === 1 ? C.accent : C.fgDim,
                          textAlign: 'left',
                          padding: '8px 12px 8px',
                          borderBottom: `1px solid ${C.border}`,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {FEATURE_GROUPS.map((g) => (
                    <Fragment key={g.group}>
                      <tr>
                        <th
                          colSpan={5}
                          scope="colgroup"
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: C.fgDim,
                            textAlign: 'left',
                            padding: '12px 12px 4px',
                            letterSpacing: '0.05em',
                          }}
                        >
                          {g.group}
                        </th>
                      </tr>
                      {g.rows.map((row) => (
                        <tr key={row.label}>
                          <th
                            scope="row"
                            style={{
                              fontSize: 11.5,
                              fontWeight: 600,
                              color: C.fg,
                              textAlign: 'left',
                              padding: '7px 12px',
                              borderBottom: `1px solid ${alpha(C.border, 45)}`,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {row.label}
                          </th>
                          <td
                            style={{
                              fontSize: 11.5,
                              fontWeight: row.notConfigured ? 500 : 600,
                              color: row.notConfigured ? C.fgMuted : C.fg,
                              padding: '7px 12px',
                              borderBottom: `1px solid ${alpha(C.border, 45)}`,
                            }}
                          >
                            {row.free}
                          </td>
                          {['Pro', 'Max', 'Ultra'].map((tier) => (
                            <td
                              key={`${row.label}-${tier}`}
                              style={{
                                fontSize: 11.5,
                                color: C.fgDim,
                                padding: '7px 12px',
                                borderBottom: `1px solid ${alpha(C.border, 45)}`,
                              }}
                            >
                              —
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function BreakdownTable({ title, slices }: { title: string; slices: UsageSlice[] }) {
  return (
    <div style={{ background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 10, overflow: 'hidden', minWidth: 220 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: C.fgDim, padding: '9px 12px', borderBottom: `1px solid ${alpha(C.border, 60)}`, letterSpacing: '0.08em', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}>
        {title}
      </div>
      {slices.length === 0 ? (
        <div style={{ padding: '12px 14px', fontSize: 11.5, color: C.fgMuted }}>No recorded usage yet.</div>
      ) : (
        slices.map((s) => (
          <div key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${alpha(C.border, 40)}`, fontSize: 11.5 }}>
            <span style={{ flex: 1, minWidth: 0, color: C.fg, fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={s.key}>
              {s.key}
            </span>
            <span style={{ color: C.fgMuted, flexShrink: 0 }}>{s.requests} req</span>
            {s.failures > 0 ? <span style={{ color: C.danger, flexShrink: 0 }}>{s.failures} fail</span> : null}
            <span style={{ color: C.fgMuted, flexShrink: 0, fontFamily: 'var(--font-mono)' }}>{s.tokensUsed} tok</span>
          </div>
        ))
      )}
    </div>
  );
}

// ------------------------------------------------------------------- page

export default function PlanUsageSettings() {
  const router = useRouter();
  const { snapshot } = useGatewayData();
  const [mounted, setMounted] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  // Hydration flag — render-time adjustment instead of setState-in-effect.
  if (!mounted) setMounted(true);

  const usage = snapshot?.usage ?? null;
  const hasUsage = (usage?.totalRequests ?? 0) > 0;

  interface UsageCell {
    label: string;
    value: string;
    muted?: boolean;
    title?: string;
  }

  const usageCells: UsageCell[] = [
    { label: 'Requests', value: usage ? String(usage.totalRequests) : '—' },
    { label: 'Tokens consumed', value: usage ? String(usage.tokensUsed) : '—' },
    { label: 'Input tokens', value: 'Not tracked yet', muted: true },
    { label: 'Output tokens', value: 'Not tracked yet', muted: true },
    { label: 'Remaining allowance', value: 'Unmetered — no plan limits configured', muted: true },
    { label: 'Usage percentage', value: '— (no allowance configured)', muted: true },
    {
      label: 'Requests today / reset date',
      value: 'Not tracked',
      muted: true,
      title: 'The gateway does not record billing periods yet',
    },
    { label: 'Success rate', value: usage && hasUsage ? fmtPct(usage.successRate) : '—' },
    { label: 'Avg latency', value: usage && hasUsage ? `${usage.avgLatencyMs} ms` : '—' },
  ];

  const EXPLAINERS = [
    { term: 'Tokens', body: 'Units of model input and output text. The gateway counts them for every request it routes.' },
    { term: 'Requests', body: 'One chat or generation call through the AI gateway, counted whether it succeeds or fails.' },
    { term: 'Generation limits', body: 'How many test plans and test cases you can create. Not connected to a plan yet.' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, maxWidth: 1040 }}>
      <style>{PLAN_GRID_CSS}</style>

      <header>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.fg, margin: 0, letterSpacing: '-0.02em' }}>Plan &amp; Usage</h1>
        <p style={{ fontSize: 13, color: C.fgMuted, margin: '4px 0 0' }}>Your current plan, available upgrades and tracked usage</p>
      </header>

      {/* 1 · Current plan — Free, with only its genuinely configured facts. */}
      <CurrentPlanHero />

      {/* 2 · Available plans — compact, consistently sized, honest. Free is
          the current plan; Pro and Max are planned; Ultra is not configured.
          No prices, allowances or entitlements are invented, and upgrade
          actions stay disabled because billing is not connected. */}
      <section aria-label="Available plans" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
          <div className="pu-plans-grid">
            <PlanCard
              tier="Free"
              chip="Current plan"
              chipTone="success"
              description="Everything SEPYANT offers today — no billing or metered limits attached."
              highlights={FREE_HIGHLIGHTS}
              footnote="You are on this plan."
            />
            <PlanCard
              tier="Pro"
              chip="Planned"
              chipTone="muted"
              description="Planned tier for growing QA teams."
              action={
                <button
                  disabled
                  aria-disabled="true"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12.5,
                    fontWeight: 700,
                    padding: '9px 14px',
                    borderRadius: 8,
                    border: `1px solid ${C.border}`,
                    background: C.surface2,
                    color: C.fgMuted,
                    cursor: 'not-allowed',
                    opacity: 0.8,
                    marginTop: 'auto',
                  }}
                >
                  Coming soon
                </button>
              }
            />
            <PlanCard
              tier="Max"
              chip="Planned"
              chipTone="muted"
              description="Planned tier above Pro for heavier usage."
              action={
                <button
                  disabled
                  aria-disabled="true"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12.5,
                    fontWeight: 700,
                    padding: '9px 14px',
                    borderRadius: 8,
                    border: `1px solid ${C.border}`,
                    background: C.surface2,
                    color: C.fgMuted,
                    cursor: 'not-allowed',
                    opacity: 0.8,
                    marginTop: 'auto',
                  }}
                >
                  Coming soon
                </button>
              }
            />
            <PlanCard
              tier="Ultra"
              chip="Not configured"
              chipTone="muted"
              description="Planned top tier."
              footnote="Will be defined alongside Pro and Max."
            />
          </div>
        </div>
        <BillingBanner />
      </section>

      {/* 3 · Detailed comparison — collapsed by default. */}
      <ComparePlanFeatures />

      {/* 4 · Usage — real gateway tracker data; honest dashes and "Not
          tracked" strings when the gateway does not record something.
          Requests and tokens are separate, never conflated. No progress
          bars or invented figures. */}
      <section aria-labelledby="usage-card">
        <div
          id="usage-card"
          style={{
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Coins size={16} style={{ color: C.fgMuted }} />
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: C.fg }}>Usage</div>
              <div style={{ fontSize: 11.5, color: C.fgMuted, marginTop: 1 }}>
                Recorded by the AI gateway for requests routed through it. Token usage only — no pricing data is connected, so no cost is displayed.
              </div>
            </div>
          </div>

          {mounted && !hasUsage ? (
            <div
              style={{
                border: `1px dashed ${C.muted}`,
                borderRadius: 10,
                padding: '22px 18px',
                textAlign: 'center',
                fontSize: 12.5,
                color: C.fgMuted,
                lineHeight: 1.55,
              }}
            >
              No gateway traffic has been recorded yet. Usage appears here after requests run through the gateway.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
              {usageCells.map((c) => (
                <div key={c.label} style={{ background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.fgMuted }}>{c.label}</div>
                  <div
                    title={c.title}
                    style={{
                      fontSize: c.muted ? 12 : 16,
                      fontWeight: c.muted ? 600 : 700,
                      color: c.muted ? C.fgMuted : C.fg,
                      marginTop: 3,
                      lineHeight: 1.4,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {c.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Progressive disclosure: the provider/model/task/failure-class
              breakdown opens on demand instead of always occupying the page. */}
          <button
            onClick={() => setAnalyticsOpen((o) => !o)}
            aria-expanded={analyticsOpen}
            style={{
              alignSelf: 'flex-start',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 12.5,
              fontWeight: 600,
              color: C.fgDim,
              background: C.surface2,
              border: `1px solid ${C.border}`,
              borderRadius: 8,
              cursor: 'pointer',
              padding: '8px 13px',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.accent, 6))}
            onMouseLeave={(e) => (e.currentTarget.style.background = C.surface2)}
          >
            {analyticsOpen ? 'Hide usage analytics' : 'View usage analytics'}
            <ChevronDown size={14} style={{ transform: analyticsOpen ? 'rotate(180deg)' : 'none', transition: 'transform 140ms ease' }} />
          </button>

          {analyticsOpen ? (
            <div className="sb-expand" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
              <BreakdownTable title="By provider" slices={usage?.byProvider ?? []} />
              <BreakdownTable title="By model" slices={usage?.byModel ?? []} />
              <BreakdownTable title="By task" slices={usage?.byTask ?? []} />
              <BreakdownTable title="By failure class" slices={usage?.byFailureClass ?? []} />
              <div style={{ fontSize: 11.5, color: C.fgMuted, gridColumn: '1 / -1', lineHeight: 1.55 }}>
                Breakdowns reflect the gateway&apos;s tracked attempts. Providers that do not report token counts show incomplete token figures — requests are
                counted regardless.
              </div>
            </div>
          ) : null}

          <button
            onClick={() => router.push('/settings/gateway')}
            style={{
              alignSelf: 'flex-start',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 600,
              color: C.accent,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            Full analytics in Models &amp; Gateway
            <ChevronRight size={14} />
          </button>
        </div>
      </section>

      {/* Explainer — plain-English definitions so the usage figures are not
          mistaken for billing data. */}
      <section aria-labelledby="plan-usage-explainer">
        <div
          style={{
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div id="plan-usage-explainer" style={{ fontSize: 14, fontWeight: 700, color: C.fg }}>
            What do these numbers mean?
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {EXPLAINERS.map((e) => (
              <div key={e.term} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.fg }}>{e.term}</div>
                <div style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.55 }}>{e.body}</div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
