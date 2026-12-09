import type { NextConfig } from "next";

// Static export: the whole app is client-side and local-first, so it can be
// precached by the service worker and run fully offline.
const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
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
