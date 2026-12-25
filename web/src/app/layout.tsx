import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hello BAU — Anonymous 1-to-1 Voice Call",
  description:
    "Direct, anonymous, zero-log 1-to-1 WebRTC audio calls. No login, no history, created by Imran & Arefin.",
  applicationName: "Hello BAU",
};

export const viewport: Viewport = {
  themeColor: "#080b10",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="en"
      className="dark"
      style={{ colorScheme: "dark", backgroundColor: "#080b10" }}
      suppressHydrationWarning
    >
      <body
        className="bg-obsidian text-slate-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200"
        style={{ backgroundColor: "#080b10", color: "#f1f5f9" }}
      >
        {children}
      </body>
    </html>
  );
}
