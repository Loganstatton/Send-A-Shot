import type { MetadataRoute } from 'next';

// Crawlers may fetch pages (link previews of shared early-proof cards need that); during the beta every page
// carries a "noindex" tag instead (app/layout.tsx), which keeps NEXT out of search results.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/', disallow: ['/api/', '/admin/'] }] };
}
