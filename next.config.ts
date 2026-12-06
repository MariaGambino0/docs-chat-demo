import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Without this, Next walks up looking for a lockfile and can settle on a
  // stray one in the home directory, making the user's whole profile the
  // project root.
  turbopack: { root: import.meta.dirname },

  // pdfjs-dist and mammoth are CommonJS libraries that read files and fonts at
  // runtime. Bundling them into the server build breaks those lookups, so they
  // are left as plain node_modules requires.
  serverExternalPackages: ["pdfjs-dist", "mammoth"],
};

export default nextConfig;
