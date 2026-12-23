import type { MetadataRoute } from 'next';

/** Lets the panel be added to a phone's Home Screen: on an iPhone the only way to notifications. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'MondaPac Seller',
    short_name: 'Seller panel',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/icon-512-maskable.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
