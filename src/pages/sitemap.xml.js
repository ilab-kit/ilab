// sitemap.xml for search engines (submit https://ilab-kit.github.io/ilab/sitemap.xml in Google Search Console).
// Lists every page, including one page per course in lectures.yaml.
import { load } from "../lib/data.js";

export function GET({ site }) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const paths = [
    "/",
    "/research/",
    "/members/",
    "/publications/",
    "/patents/",
    "/projects/",
    "/news/",
    "/equipment/",
    "/lectures/",
    ...load("lectures").map((c) => `/lectures/${c.id}/`),
  ];
  const today = new Date().toISOString().slice(0, 10);
  const urls = paths
    .map((p) => `  <url><loc>${new URL(base + p, site).href}</loc><lastmod>${today}</lastmod></url>`)
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
