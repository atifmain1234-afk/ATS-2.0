import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ATS 2.0 | Evidence-first talent intelligence",
  description: "Zero-signup recruitment and campus placement intelligence that audits resume claims against real code.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
