import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  allowedDevOrigins: ["127.0.0.1", "**.devtunnels.ms"],
  cacheComponents: true,
  partialPrefetching: true,
  // Every image is a small SVG or a Slack avatar, so the optimizer and its
  // native sharp binary are never needed. The Dockerfile deletes sharp from
  // the standalone output so one build can ship to both amd64 and arm64.
  images: { unoptimized: true },
  experimental: {
    // How much of a request src/proxy.ts holds in memory. The biggest real
    // ones are uploads, at 800 KB.
    proxyClientMaxBodySize: "2mb",
  },
  async headers() {
    // Nothing here is meant to be framed: public/widget.js draws its own card.
    // Not a Content-Security-Policy: one set here replaces a route's own, and
    // uploaded files have a much stricter one.
    return [
      {
        source: "/:path*",
        headers: [{ key: "X-Frame-Options", value: "DENY" }],
      },
    ];
  },
};

export default nextConfig;
