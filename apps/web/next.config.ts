import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://127.0.0.1:8000";

const config: NextConfig = {
  // A self-contained server for the Docker image; tracing starts at the monorepo root.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  devIndicators: false,
  transpilePackages: ["@flowforge/shared"],
  experimental: {
    // Requests to /api pass through this server, which otherwise cuts bodies at 10 MB. Uploads
    // may be 20 MB; a little more lets the API answer an oversized one with its own message.
    proxyClientMaxBodySize: "25mb",
  },
  rewrites: async () => [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }],
};

export default config;
