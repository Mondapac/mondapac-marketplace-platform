import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export default {
  root: here('.'),
  resolve: {
    alias: {
      'next/navigation': here('../settings-shots/nav-stub.ts'),
      'next/font/local': here('../next-font-local.ts'),
      'server-only': here('../server-only.ts'),
    },
  },
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  build: { outDir: here('./dist'), emptyOutDir: true },
};
