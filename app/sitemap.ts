import type { MetadataRoute } from "next";
import { origin, publicPaths, searchable } from "./landing/siteMetadata";

export default function sitemap(): MetadataRoute.Sitemap {
  return searchable ? publicPaths.map((path) => ({ url: new URL(path, origin).href })) : [];
}
