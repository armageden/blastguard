import type { NextConfig } from 'next';

// Content-Security-Policy for the app shell. connect-src is the interesting
// part: the browser talks to the Amplify Data/Auth backend (the deployed URL,
// if configured, plus the Amplify and AWS hosts) and nowhere else. `unsafe-
// inline` is required by the inline Tailwind/Next runtime styles, but not for
// connect-src — a fetch target is never an inline script.
const backendUrl = process.env.AMPLIFY_BACKEND_URL;
const connectSrc = [
  "'self'",
  ...(backendUrl ? [backendUrl] : []),
  'https://*.amplify.app',
  'https://*.amazonaws.com',
].join(' ');

const contentSecurityPolicy = [
  "default-src 'self'",
  `connect-src ${connectSrc}`,
  "img-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL,
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY,
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
