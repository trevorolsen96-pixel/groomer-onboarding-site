import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The video converter is a program file, not code: keep it out of the
  // bundle and ship it with the one route that runs it.
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/p/[[]id[]]": ["./node_modules/ffmpeg-static/ffmpeg"],
  },
  async headers() {
    return [
      {
        source: "/admin/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
      {
        source: "/admin",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
};

export default nextConfig;
