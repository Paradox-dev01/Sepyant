import GatewayManager from '@/components/gateway-dashboard/GatewayManager';

// [SETTINGS · MODELS & GATEWAY] The gateway management page: overview, models,
// providers, routing workflow, fallback configuration, analytics and logs —
// wired to the standalone AI Gateway through /api/gateway/*.
export default function SettingsGatewayPage() {
  return <GatewayManager />;
}
