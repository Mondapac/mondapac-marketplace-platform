// Built-manifest check (language module phase 5): after `pnpm build`, the built API must load the
// translation key manifest through `@mondapac/translation-kit/manifest`, with its keys. A package
// that was not built, or a generator that wrote nothing, would make the release step of the
// translation keys fail on the worker, so the build fails here instead.
//
// Usage: node scripts/check-built-manifest.mjs   (run by `pnpm build`)
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fromApi = createRequire(path.join(root, 'apps/api/package.json'));
const problems = [];
try {
  const { MANIFEST } = fromApi('@mondapac/translation-kit/manifest');
  if (!MANIFEST || !Array.isArray(MANIFEST.keys) || MANIFEST.keys.length < 100) {
    problems.push('the manifest has too few keys');
  } else if (!Number.isSafeInteger(MANIFEST.release) || MANIFEST.release < 1) {
    problems.push('the manifest has no release ordinal');
  } else if (new Set(MANIFEST.keys.map((entry) => entry.key)).size !== MANIFEST.keys.length) {
    problems.push('the manifest has a key twice');
  } else {
    for (const kind of ['site', 'email', 'admin', 'seller']) {
      if (!MANIFEST.keys.some((entry) => entry.kind === kind)) {
        problems.push(`the manifest has no ${kind} keys`);
      }
    }
  }
} catch (error) {
  problems.push(
    `the API cannot load the manifest: ${error instanceof Error ? error.message : error}`,
  );
}
if (problems.length > 0) {
  process.stderr.write(`built manifest check failed:\n - ${problems.join('\n - ')}\n`);
  process.exit(1);
}
process.stdout.write('built manifest check ok\n');
