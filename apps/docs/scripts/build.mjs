#!/usr/bin/env node
// Builds the documentation site: first the pages made from the code, then the two editions
// (dist/team and dist/public), then checks every link and that nothing of the team is in public.
//
//   node scripts/build.mjs [team|public]     one edition only
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { AUDIENCES, GUIDES } from '../audience.mjs';
import { TRANSLATIONS } from '../src/i18n.mjs';
import { generate } from './generate.mjs';
import { brokenLinks } from './lib/links.mjs';
import { DOCS } from './lib/repo.mjs';

const wanted = process.argv[2] === undefined ? [...AUDIENCES] : [process.argv[2]];
for (const audience of wanted) {
  if (!AUDIENCES.includes(audience)) throw new Error(`Unknown edition "${audience}"`);
}
const astro = join(
  dirname(createRequire(import.meta.url).resolve('astro/package.json')),
  'bin/astro.mjs',
);

generate();
for (const audience of wanted) {
  const out = join(DOCS, 'dist', audience);
  rmSync(out, { recursive: true, force: true });
  const run = spawnSync(process.execPath, [astro, 'build', '--silent'], {
    cwd: DOCS,
    env: { ...process.env, DOCS_AUDIENCE: audience, ASTRO_TELEMETRY_DISABLED: '1' },
    stdio: 'inherit',
  });
  // Types for an editor. The site is plain JavaScript, and lint would read the folder.
  rmSync(join(DOCS, '.astro'), { recursive: true, force: true });
  if (run.status !== 0) process.exit(run.status ?? 1);

  const problems = brokenLinks(out);
  if (audience === 'public') {
    for (const guide of GUIDES) {
      for (const start of ['', ...TRANSLATIONS]) {
        if (!guide.public && existsSync(join(out, start, guide.folder))) {
          problems.push(`${guide.label} is in the public edition`);
        }
      }
    }
  }
  if (problems.length > 0) {
    console.error(`docs: ${problems.length} problem(s) in the ${audience} edition:`);
    for (const problem of problems.slice(0, 50)) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(`docs: ${audience} edition built in apps/docs/dist/${audience}, all links work`);
}
