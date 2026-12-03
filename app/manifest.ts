import type { MetadataRoute } from 'next';

// "Add to Home Screen": NEXT opens full-screen from a phone's home screen, with its own name and icon.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "NEXT — Discover tomorrow's biggest artists",
    short_name: 'NEXT',
    description: 'Back emerging musicians early with free virtual credits and prove you found them first.',
    start_url: '/next',
    scope: '/',
    display: 'standalone',
    background_color: '#140c0b',
    theme_color: '#140c0b',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
