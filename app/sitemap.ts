import { FRICTION_PAGES } from "@/lib/friction-pages";
import { ASK_PAGES } from "@/lib/ask-pages";
import type { MetadataRoute } from "next";
import { createClient } from "@supabase/supabase-js";
import {
  buildSitemapEntries,
} from "@/lib/listing-seo";
import type { BrowseProvider } from "@/lib/browse-surface";

export const revalidate = 900;

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://vacantless-app.vercel.app";

// S728: the public marketing pages, always listed. The browse surface's
// listing pages follow when it is on.
const WWW = "https://www.vacantless.com";
const MARKETING_PAGES: MetadataRoute.Sitemap = [
  { url: `${WWW}/`, changeFrequency: "weekly", priority: 1 },
  // S875: every plan on its own page.
  { url: `${WWW}/pricing`, changeFrequency: "monthly", priority: 0.9 },
  { url: `${WWW}/realtors`, changeFrequency: "monthly", priority: 0.8 },
  { url: `${WWW}/partners`, changeFrequency: "monthly", priority: 0.5 },
  { url: `${WWW}/compare/showinghero`, changeFrequency: "monthly", priority: 0.8 },
  { url: `${WWW}/compare/singlekey`, changeFrequency: "monthly", priority: 0.8 },
  { url: `${WWW}/compare/tenantcloud`, changeFrequency: "monthly", priority: 0.8 },
  { url: `${WWW}/how-to`, changeFrequency: "monthly", priority: 0.7 },
  { url: `${WWW}/tools/rent-increase`, changeFrequency: "monthly", priority: 0.9 },
  { url: `${WWW}/tools/standard-lease`, changeFrequency: "monthly", priority: 0.9 },
  { url: `${WWW}/tools/n4`, changeFrequency: "monthly", priority: 0.9 },
  { url: `${WWW}/tools/n8`, changeFrequency: "monthly", priority: 0.9 },
  { url: `${WWW}/tools/n12`, changeFrequency: "monthly", priority: 0.9 },
  { url: `${WWW}/tools`, changeFrequency: "monthly", priority: 0.8 },
  // S777: the friction pages (lib/friction-pages.ts).
  { url: `${WWW}/fix`, changeFrequency: "monthly", priority: 0.8 },
  ...FRICTION_PAGES.map((f) => ({ url: `${WWW}/fix/${f.slug}`, changeFrequency: "monthly" as const, priority: 0.8 })),
  // S783: landlord questions (lib/ask-pages.ts).
  { url: `${WWW}/ask`, changeFrequency: "monthly", priority: 0.8 },
  ...ASK_PAGES.map((p) => ({ url: `${WWW}/ask/${p.slug}`, changeFrequency: "monthly" as const, priority: 0.8 })),
  { url: `${WWW}/about`, changeFrequency: "monthly", priority: 0.5 },
  { url: `${WWW}/privacy`, changeFrequency: "yearly", priority: 0.2 },
  { url: `${WWW}/terms`, changeFrequency: "yearly", priority: 0.2 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (process.env.BROWSE_SURFACE_ENABLED !== "true") return MARKETING_PAGES;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return MARKETING_PAGES;

  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data, error } = await supabase.rpc("get_public_browse_listings");
  if (error || !Array.isArray(data)) return MARKETING_PAGES;

  return [
    ...MARKETING_PAGES,
    ...buildSitemapEntries(data as BrowseProvider[], { baseUrl: APP_URL }).map((entry) => ({ url: entry.url })),
  ];
}
