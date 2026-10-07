import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ECHO · music sampling graph",
  description: "Interactive music relationship graph on a synthetic catalogue: sample lineage, audio fingerprinting, genre communities through the decades, scene diffusion.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#07060a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
