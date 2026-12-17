import type { MetadataRoute } from "next";
import { origin, searchable } from "./landing/siteMetadata";

export default function robots(): MetadataRoute.Robots {
  if (!searchable) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/app/",
        "/ops",
        "/k/",
        "/g/",
        "/go/",
        "/m/",
        "/o/",
        "/open/",
        "/telegram",
        "/sign-",
        "/start",
        "/join",
      ],
    },
    sitemap: origin + "/sitemap.xml",
  };
}
