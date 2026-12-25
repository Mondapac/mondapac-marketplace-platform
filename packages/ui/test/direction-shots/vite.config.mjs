import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export default {
  root: here('.'),
  // Tailwind's PostCSS plugin is a dependency of the panels, not of the kit.
  css: { postcss: here('../../../../apps/admin') },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir: process.env.SHOTS_DIST ?? here('./dist'), emptyOutDir: true },
};
