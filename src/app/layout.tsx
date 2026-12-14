import type { Metadata, Viewport } from "next";
import { PwaRegistration } from "@/components/pwa-registration";
import { SessionMonitor } from "@/components/session-monitor";
import { FirstRunGuide } from "@/components/first-run-guide";
import "./globals.css";

export const metadata: Metadata = {
  title: "SJ Inventory",
  description: "Daily logistics inventory, made simple.",
  manifest: "/manifest.webmanifest?v=2",
  icons: {
    icon: [
      { url: "/brand/favicon.ico?v=2", type: "image/x-icon" },
      { url: "/brand/favicon-32.png?v=2", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon-48.png?v=2", sizes: "48x48", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#2563EB",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}<PwaRegistration /><SessionMonitor /><FirstRunGuide /></body>
    </html>
  );
}
