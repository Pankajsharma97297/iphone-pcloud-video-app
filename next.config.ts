import type { NextConfig } from "next";
const isDevelopment = process.env.NODE_ENV === "development";
const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep `next dev` output separate from `next build`; both otherwise rewrite `.next`.
  distDir: isDevelopment ? ".next-dev" : ".next",
  outputFileTracingRoot: process.cwd(),
  async headers() {
    return [
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Content-Type", value: "application/manifest+json; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};
export default nextConfig;
