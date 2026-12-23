import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // 停用 next dev 自動生成／回寫根目錄 AGENTS.md 的行為
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
