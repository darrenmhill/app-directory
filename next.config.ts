import type { NextConfig } from "next";
import { hostRewrites } from "./src/lib/apps";

const nextConfig: NextConfig = {
  output: "standalone",
  rewrites: async () => ({ beforeFiles: hostRewrites() }),
  serverExternalPackages: ["@prisma/client"],
};

export default nextConfig;
