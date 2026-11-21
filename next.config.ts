import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Parity with the TanStack app, which never ran under StrictMode.
  // Re-enable after migration as a separate, tested change.
  reactStrictMode: false,
  reactCompiler: true,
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
