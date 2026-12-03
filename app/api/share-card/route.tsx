import { renderShareCard } from '@/lib/share-card';

// Preview image for shared NEXT links (see openGraph in app/layout.tsx and app/signup/page.tsx).
export async function GET(req: Request) {
  const invite = new URL(req.url).searchParams.get('v') === 'invite';
  const image = renderShareCard(invite ? { eyebrow: "YOU'RE INVITED · PRIVATE BETA" } : {});
  image.headers.set('Cache-Control', 'public, max-age=86400');
  return image;
}
