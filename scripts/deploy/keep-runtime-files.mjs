#!/usr/bin/env node
// Last step of every production image (apps/*/Dockerfile): deletes everything in the image's copy of
// the repository that the running program does not need, so a server holds no technical document, test,
// tool, playbook or other app (owner request of 31 Dec 2026).
//
//   node scripts/deploy/keep-runtime-files.mjs <api|migrate|web|seller|admin> <root>
//
// It works from a list of what to KEEP: a new folder in the repository stays out of the images until
// someone adds it here. After deleting, it reads the tree again and fails the build when a file of a
// kind that never belongs on a server is left. It refuses a folder that holds a .git, so it cannot
// empty a developer's checkout by mistake.
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BUILT = ['package.json', 'dist', 'node_modules'];
const SOURCE = ['package.json', 'src', 'node_modules'];
const SITE = [
  'package.json',
  'node_modules',
  '.next',
  'public',
  'messages',
  'server.mjs',
  'next.config.ts',
];
const packages = (names, keep) =>
  Object.fromEntries(names.map((name) => [`packages/${name}`, keep]));
const site = (name, extra = {}) => ({
  '': ['package.json', 'node_modules'],
  [`apps/${name}`]: SITE,
  // The map's worker, which server.mjs copies into public/ at the start; the seller panel has no map.
  ...(name === 'seller' ? {} : { [`apps/${name}/scripts`]: ['copy-map-worker.mjs'] }),
  // The source packages are read as TypeScript by server.mjs and next.config.ts.
  ...packages(['panel-server', 'ui'], SOURCE),
  ...packages(['translation-kit'], BUILT),
  ...extra,
});
/** The panels also read the import file parser. */
const PARSER = packages(['platform-import'], BUILT);

/** What each image keeps: folder of the repository -> the names in it that stay. */
export const KEEP = {
  api: {
    '': ['package.json', 'node_modules', 'config'],
    'apps/api': BUILT,
    ...packages(['shared-kernel', 'platform-import', 'translation-kit'], BUILT),
  },
  migrate: {
    '': ['package.json', 'pnpm-workspace.yaml', 'node_modules', 'prisma.config.ts'],
    prisma: ['schema', 'migrations'],
    'scripts/db': ['require-roles.sql'],
  },
  web: site('web'),
  seller: site('seller', PARSER),
  admin: site('admin', PARSER),
};

/** Files inside the kept folders that only developers and tests use. */
const DEVELOPER_ONLY = [
  /\.(spec|test|db-spec|e2e)\.[cm]?[jt]sx?$/,
  /\.d\.[cm]?ts$/,
  /\.map$/,
  /\.tsbuildinfo$/,
  /\.mdx?$/,
  /^(test|tests|testing|__tests__|__snapshots__)$/,
];
/** `next build` leaves its cache; the running site makes its own. */
const BUILD_CACHE = new Set(['cache']);

const isFolder = (path) => lstatSync(path).isDirectory();
const developerOnly = (name) => DEVELOPER_ONLY.some((pattern) => pattern.test(name));

/** Every path under a kept folder, without going into node_modules or the built site. */
function* walk(folder) {
  for (const name of readdirSync(folder)) {
    if (name === 'node_modules' || name === '.next') continue;
    const path = join(folder, name);
    yield { name, path };
    if (existsSync(path) && isFolder(path)) yield* walk(path);
  }
}

/** Deletes what `folder` does not keep; the parents of a kept folder stay. */
function clear(root, folder, keep) {
  const prefix = folder === '' ? '' : `${folder}/`;
  const parents = Object.keys(keep)
    .filter((key) => key.startsWith(prefix) && key !== folder)
    .map((key) => key.slice(prefix.length).split('/')[0]);
  const stays = new Set([...(keep[folder] ?? []), ...parents]);
  for (const name of readdirSync(join(root, folder)))
    if (!stays.has(name)) rmSync(join(root, folder, name), { recursive: true, force: true });
  for (const parent of new Set(parents)) clear(root, `${prefix}${parent}`, keep);
}

/** Empties `root` down to the runtime files of `image`; throws when something else is left. */
export function keepRuntimeFiles(image, root) {
  const keep = KEEP[image];
  if (keep === undefined)
    throw new Error(`unknown image ${image} (images: ${Object.keys(KEEP).join(', ')})`);
  if (existsSync(join(root, '.git')))
    throw new Error(`${root} is a git checkout; this script only runs in an image build`);
  for (const [folder, names] of Object.entries(keep))
    for (const name of names)
      // A package without dependencies has no node_modules; the rest must be there.
      if (name !== 'node_modules' && !existsSync(join(root, folder, name)))
        throw new Error(`${join(folder, name)} is missing: was the build run before this step?`);
  clear(root, '', keep);
  for (const { name, path } of walk(root))
    if (developerOnly(name)) rmSync(path, { recursive: true, force: true });
  for (const folder of Object.keys(keep)) {
    const built = join(root, folder, '.next');
    if (existsSync(built))
      for (const name of readdirSync(built))
        if (BUILD_CACHE.has(name)) rmSync(join(built, name), { recursive: true, force: true });
  }
  const left = [...walk(root)].filter(({ name }) => developerOnly(name) || name.startsWith('.env'));
  if (left.length > 0)
    throw new Error(`left in the ${image} image: ${left.map(({ path }) => path).join(', ')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [image, root] = process.argv.slice(2);
  if (image === undefined || root === undefined) {
    console.error('usage: node keep-runtime-files.mjs <image> <root>');
    process.exit(1);
  }
  keepRuntimeFiles(image, resolve(root));
  console.log(`${image}: only the runtime files are left`);
}
