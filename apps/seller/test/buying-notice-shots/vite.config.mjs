import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export default {
  root: here('.'),
  css: { postcss: here('../..') },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir: process.env.SHOTS_DIST ?? here('./dist'), emptyOutDir: true },
};
