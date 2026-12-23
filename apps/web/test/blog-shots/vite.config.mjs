import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export default {
  root: here('.'),
  resolve: {
    alias: {
      'next/navigation': here('../brand-pictures-shots/nav-stub.ts'),
      'server-only': here('../server-only.ts'),
    },
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir: process.env.SHOTS_DIST ?? here('./dist'), emptyOutDir: true },
};
