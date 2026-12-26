#!/usr/bin/env node
// Runs the team edition with live reload while you write: http://localhost:3005
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { generate } from './generate.mjs';
import { DOCS } from './lib/repo.mjs';

generate();
const astro = join(
  dirname(createRequire(import.meta.url).resolve('astro/package.json')),
  'bin/astro.mjs',
);
const run = spawnSync(process.execPath, [astro, 'dev', '--port', '3005'], {
  cwd: DOCS,
  env: { DOCS_AUDIENCE: 'team', ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
  stdio: 'inherit',
});
process.exit(run.status ?? 0);
