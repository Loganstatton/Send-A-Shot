import type { MetadataRoute } from 'next';

// Crawlers may fetch pages (link previews of shared early-proof cards need that); during the beta every page
// carries a "noindex" tag instead (app/layout.tsx), which keeps NEXT out of search results.
export default function robots(): MetadataRoute.Robots {
  // The preview images for shared links live under /api/, so those two stay fetchable (the longer rule wins).
  return { rules: [{ userAgent: '*', allow: ['/', '/api/share-card', '/api/next/proof/'], disallow: ['/api/', '/admin/'] }] };
}
