import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { staticSecurityHeaders } from './src/infrastructure/security/security-headers';

const withNextIntl = createNextIntlPlugin('./src/infrastructure/i18n/request.ts');

const nextConfig: NextConfig = {
  // Emit .next/standalone — a self-contained server bundle with only the
  // node_modules actually reachable at runtime. Keeps the runtime image small.
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // The floating dev badge overlaps the sidebar user card.
  devIndicators: false,
  // pino uses worker threads / dynamic requires — keep it out of the bundle.
  serverExternalPackages: ['pino', 'pino-pretty'],
  experimental: {
    // proxy.ts buffers every request body, 10MB by default: uploads travel as
    // base64 JSON, and the backend takes up to BODY_LIMIT (16mb), so this matches it.
    proxyClientMaxBodySize: '16mb',
  },
  // SME console pages that AppCore now provides (links inside the lending screens still use them).
  async redirects() {
    return [
      { source: '/admin/login', destination: '/login', permanent: false },
      { source: '/admin/change-password', destination: '/profile?tab=security', permanent: false },
      { source: '/admin/users', destination: '/users', permanent: false },
      { source: '/admin/access-control', destination: '/roles', permanent: false },
      { source: '/admin/audit-logs', destination: '/audit', permanent: false },
      { source: '/admin/no-access', destination: '/forbidden', permanent: false },
      // AppCore owns /profile; the borrower profile is /me.
      { source: '/borrower/profile', destination: '/me', permanent: false },
    ];
  },
  async headers() {
    return [
      { source: '/:path*', headers: staticSecurityHeaders(process.env.NODE_ENV === 'production') },
      // The BFF relays live, per-user backend data and most routes set no cache
      // lifetime of their own, which leaves a shared proxy cache free to assume
      // one and hand one caller JSON meant for another. Say no-store instead.
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
};

export default withNextIntl(nextConfig);
