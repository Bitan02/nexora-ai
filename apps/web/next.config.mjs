/** @type {import('next').NextConfig} */
const apiOrigin = process.env.API_INTERNAL_URL || 'http://localhost:4000';

const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // The browser talks only to this origin; /api/* is proxied to the API server so the
  // session cookie is first-party and no browser CORS is involved.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};
export default nextConfig;
