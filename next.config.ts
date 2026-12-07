import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagem Docker enxuta (server.js standalone) + deploy direto na Vercel.
  output: "standalone",
  reactStrictMode: true,
};

export default nextConfig;
