import type { Metadata } from "next";
import { pilot } from "./platformCopy";

export const origin = "https://hey-maya.ai";
export const searchable = process.env.VERCEL_ENV === "production";
export const publicPaths = ["/", "/privacy", "/terms", "/support"] as const;

export function siteMetadata(
  path: (typeof publicPaths)[number] | "/join",
  title: string,
  description: string,
): Metadata {
  const index = searchable && path !== "/join";
  const image = {
    url: new URL("/opengraph-image.png", origin),
    width: 1200,
    height: 630,
    alt: "Maya, a TikTok assistant on iPhone and in Messages. An illustrated example shows how to film an iced coffee.",
  };
  return {
    title,
    description,
    alternates: { canonical: new URL(path, origin) },
    openGraph: {
      title,
      description,
      type: "website",
      siteName: pilot.name,
      url: new URL(path, origin),
      images: [image],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
    robots: { index, follow: index },
  };
}
