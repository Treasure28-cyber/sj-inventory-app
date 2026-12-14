import type { Metadata, Viewport } from "next";
import { AppSplash } from "@/components/app-splash";
import { PwaRegistration } from "@/components/pwa-registration";
import { SessionMonitor } from "@/components/session-monitor";
import { FirstRunGuide } from "@/components/first-run-guide";
import "./globals.css";

export const metadata: Metadata = {
  title: "SJ Inventory",
  description: "Daily logistics inventory, made simple.",
  manifest: "/manifest.webmanifest?v=3",
  icons: {
    icon: [
      { url: "/brand/favicon.ico?v=3", type: "image/x-icon" },
      { url: "/brand/favicon-32.png?v=3", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png?v=3", sizes: "180x180", type: "image/png" }],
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
      <body><AppSplash />{children}<PwaRegistration /><SessionMonitor /><FirstRunGuide /></body>
    </html>
  );
}
