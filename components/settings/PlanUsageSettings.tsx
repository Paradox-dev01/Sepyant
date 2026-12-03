'use client';

// ============================================================================
// [SETTINGS · PLAN & USAGE]
// ============================================================================
// Honest surface: no billing / plan system exists in this workspace, so the
// Free/Pro comparison describes only what genuinely exists today — no prices,
// no invented entitlements and no fabricated limits. The Upgrade action is
// clearly identified as a placeholder. Usage figures come from the REAL
// gateway tracker; anything not tracked (cost, allowances) says so plainly.
// Large analytics live in the expandable section below, not on the page by
// default.
// ============================================================================

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, ChevronRight, Coins, Sparkles } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { useGatewayData } from '@/components/gateway-dashboard/useGatewayData';
import { fmtPct } from '@/components/gateway-dashboard/ui';
import { toast } from '@/components/shell/Toast';
import type { UsageSlice } from '@/lib/gateway-core';

function PlanCard({
  tier,
  badge,
  badgeTone,
  description,
  features,
  footer,
  highlighted,
}: {
  tier: string;
  badge: string;
  badgeTone: 'success' | 'muted';
  description: string;
  features: string[];
  footer: React.ReactNode;
  highlighted?: boolean;
}) {
  return (
    <div
      style={{
        flex: 1,
        minWidth: 250,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: '18px 20px',
        background: highlighted ? alpha(C.accent, 5) : C.surface,
        border: `1px solid ${highlighted ? alpha(C.accent, 32) : C.border}`,
        borderRadius: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 16, fontWeight: 700, color: C.fg }}>{tier}</span>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: badgeTone === 'success' ? C.success : C.fgMuted,
            background: badgeTone === 'success' ? alpha(C.success, 9) : C.surface2,
            border: `1px solid ${badgeTone === 'success' ? alpha(C.success, 30) : C.border}`,
            padding: '2px 8px',
            borderRadius: 999,
          }}
        >
          {badge}
        </span>
      </div>
      <div style={{ fontSize: 12, color: C.fgMuted, lineHeight: 1.55 }}>{description}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7, flex: 1 }}>
        {features.map((f) => (
          <div key={f} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: C.fgDim, lineHeight: 1.5 }}>
            <Check size={13} style={{ color: C.success, flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <span>{f}</span>
          </div>
        ))}
      </div>
      {footer}
    </div>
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

export default function PlanUsageSettings() {
  const router = useRouter();
  const { snapshot } = useGatewayData();
  const [mounted, setMounted] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  useEffect(() => setMounted(true), []);

  const usage = snapshot?.usage ?? null;
  const hasUsage = (usage?.totalRequests ?? 0) > 0;

  const usageCells = [
    { label: 'Requests', value: usage ? String(usage.totalRequests) : '—' },
    { label: 'Tokens', value: usage ? String(usage.tokensUsed) : '—' },
    { label: 'Success rate', value: usage && hasUsage ? fmtPct(usage.successRate) : '—' },
    { label: 'Avg latency', value: usage && hasUsage ? `${usage.avgLatencyMs} ms` : '—' },
    { label: 'Allowance', value: 'No plan limits' },
    { label: 'Cost', value: 'Not tracked' },
  ];

  function handleUpgrade() {
    // Honest placeholder: no billing integration exists, so the action says
    // exactly that instead of pretending a purchase flow started.
    toast('Billing is not connected yet — "Upgrade to Pro" is a placeholder action.', 'info');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 26, maxWidth: 920 }}>
      <header>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: C.fg, margin: 0, letterSpacing: '-0.02em' }}>Plan &amp; Usage</h1>
        <p style={{ fontSize: 13, color: C.fgMuted, margin: '4px 0 0' }}>Compare plans and check tracked usage</p>
      </header>

      {/* Plans — side-by-side comparison. Free lists what genuinely exists;
          Pro states plainly that no billing system defines its entitlements. */}
      <section aria-label="Plan comparison" style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        <PlanCard
          tier="Free"
          badge="Current plan"
          badgeTone="success"
          highlighted
          description="Everything SEPYANT offers today. This workspace has no billing or metered limits attached."
          features={[
            'All workspaces — projects, chats, QA library, automation and team views',
            'AI gateway with automatic model fallback and health tracking',
            'Bring-your-own provider keys (BYOK) — keys stay server-side',
            'Usage tracking for requests and tokens where providers report them',
            'No metered usage limits are enforced',
          ]}
          footer={null}
        />
        <PlanCard
          tier="Pro"
          badge="Planned"
          badgeTone="muted"
          description="No billing system is connected to this workspace yet, so Pro entitlements, pricing and limits are not defined. Details will appear here once billing is configured."
          features={['Everything in Free', 'Plan limits, invoices and upgrade flow appear only after billing is connected']}
          footer={
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button
                onClick={handleUpgrade}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 7,
                  fontSize: 13,
                  fontWeight: 700,
                  padding: '10px 16px',
                  borderRadius: 8,
                  border: 'none',
                  background: C.accent,
                  color: '#fff',
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = alpha(C.accent, 86))}
                onMouseLeave={(e) => (e.currentTarget.style.background = C.accent)}
              >
                <Sparkles size={14} />
                Upgrade to Pro
              </button>
              <div style={{ fontSize: 10.5, color: C.fgMuted, textAlign: 'center' }}>Placeholder — billing is not configured</div>
            </div>
          }
        />
      </section>

      {/* Usage — real gateway tracker data; honest dashes when nothing has
          run yet. Requests and tokens are separate, never conflated. */}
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
                    style={{
                      fontSize: 16,
                      fontWeight: 700,
                      color: c.value === 'Not tracked' || c.value === 'No plan limits' ? C.fgMuted : C.fg,
                      marginTop: 3,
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
    </div>
  );
}
