import type { NextConfig } from "next";
const isDevelopment = process.env.NODE_ENV === "development";
const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep `next dev` output separate from `next build`; both otherwise rewrite `.next`.
  distDir: isDevelopment ? ".next-dev" : ".next",
  outputFileTracingRoot: process.cwd(),
};
export default nextConfig;
