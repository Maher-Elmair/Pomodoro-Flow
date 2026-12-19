import type { NextConfig } from 'next'

// Response headers that are safe for every route. A Content-Security-Policy is
// deliberately not set here: the root layout ships an inline theme script and the app talks to
// a Supabase project whose URL is configured per deployment, so a correct policy
// has to be generated per environment (use a nonce-based policy in middleware if needed).
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
]

const nextConfig: NextConfig = {
  reactStrictMode: true,
  reactCompiler: true,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        // Static audio files change rarely; let browsers and CDNs reuse them for a week.
        source: '/sounds/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' },
        ],
      },
    ]
  },
}

export default nextConfig
