import type { Metadata } from "next";

// Admin is reachable only by typing the URL: never indexed, never followed.
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Bypass the root layout (no site header/footer)
  return <>{children}</>;
}
