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
};

export default nextConfig;
