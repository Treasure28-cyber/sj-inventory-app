import type { Metadata, Viewport } from "next";
import { PwaRegistration } from "@/components/pwa-registration";
import { SessionMonitor } from "@/components/session-monitor";
import "./globals.css";

export const metadata: Metadata = {
  title: "SJ Inventory",
  description: "Daily logistics inventory, made simple.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icons/icon.svg", apple: "/icons/icon-192.png" },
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
      <body>{children}<PwaRegistration /><SessionMonitor /></body>
    </html>
  );
}
