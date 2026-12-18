import type { Metadata } from "next";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/instrument-sans/wght-italic.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./globals.css";
import { pilot } from "./landing/platformCopy";

export const metadata: Metadata = {
  metadataBase: new URL("https://hey-maya.ai"),
  title: pilot.name,
  description: pilot.description,
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

// Only routes that use the authenticated clients mount them. The landing,
// invitation and support pages neither load a session nor contact sign-in.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
