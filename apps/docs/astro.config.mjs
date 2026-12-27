import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { readAudience } from './audience.mjs';
import { sidebarFor } from './src/nav/index.mjs';

const audience = readAudience();

export default defineConfig({
  outDir: `./dist/${audience}`,
  // One cache per audience: a team page must never come back from the cache of the other build.
  cacheDir: `./dist/.cache/${audience}`,
  vite: {
    define: {
      'import.meta.env.DOCS_AUDIENCE': JSON.stringify(audience),
      'import.meta.env.DOCS_ROOT': JSON.stringify(import.meta.dirname),
    },
  },
  integrations: [
    starlight({
      title: 'Mondapac Docs',
      favicon: '/favicon.svg',
      customCss: ['./src/styles/docs.css', './src/styles/diagrams.css', './src/styles/icons.css'],
      components: {
        SiteTitle: './src/components/SiteTitle.astro',
        Sidebar: './src/components/Sidebar.astro',
        PageTitle: './src/components/PageTitle.astro',
        Footer: './src/components/Footer.astro',
      },
      // Persian is added here as `fa: { label: 'فارسی', lang: 'fa', dir: 'rtl' }` when its pages exist.
      locales: { root: { label: 'English', lang: 'en' } },
      routeMiddleware: './src/guide-sidebar.mjs',
      sidebar: sidebarFor(audience),
      // Not a public site yet: no search engine may list it (no host is chosen).
      head: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }],
    }),
  ],
});
