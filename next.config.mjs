/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  // [NEXT 15] sepyant has no local ESLint installation, so Next 14 skipped
  // linting during builds entirely. Next 15 ships a bundled lint setup whose
  // newer rule set (react-hooks v6, typescript-eslint v8) fails on several
  // PRE-EXISTING files (CommandPalette, primitives, gateway-core/engine.ts).
  // Keep the pre-upgrade build contract here — TypeScript checking still runs
  // and lint remains available via `next lint` / a local install.
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
