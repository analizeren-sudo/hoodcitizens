/** @type {import('next').NextConfig} */

/**
 * Security headers applied to every route. Deliberately conservative:
 * no full Content-Security-Policy (Next.js inline runtime scripts, GSAP /
 * framer-motion inline styles and future wallet providers would need careful
 * allow-listing) — only frame-ancestors, which cannot break same-page assets.
 */
const securityHeaders = [
  // Enforce HTTPS for two years, including subdomains.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  // Never MIME-sniff responses.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Send only the origin cross-site; full URL same-origin.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The site uses none of these device APIs.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Block all framing (clickjacking) — CSP form plus legacy fallback.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig = {
  reactStrictMode: true,
  // Pin the workspace root: a stray lockfile in the user profile directory
  // otherwise makes Turbopack infer the wrong root.
  turbopack: {
    root: import.meta.dirname,
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
