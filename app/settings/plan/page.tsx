import PlanUsageSettings from '@/components/settings/PlanUsageSettings';

// [SETTINGS · PLAN & USAGE] Honest surface: no billing system is connected,
// so the plan card says exactly that. Usage numbers (when present) come from
// the gateway's own usage tracker.
export default function SettingsPlanPage() {
  return <PlanUsageSettings />;
}
