import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(REPO_ROOT, 'scripts/deploy/keep-runtime-files.mjs');

/** A small copy of the repository as an image build has it after the build step. */
const FILES = [
  'package.json',
  'pnpm-workspace.yaml',
  'prisma.config.ts',
  'node_modules/lib/README.md',
  'config/markets/AU.json',
  'docs/architecture/a.md',
  'design/icon.svg',
  'scripts/ops-data/index.mjs',
  'scripts/db/bootstrap.mjs',
  'scripts/db/require-roles.sql',
  'CLAUDE.md',
  'PLAYBOOK-fa.md',
  'prisma/schema/base.prisma',
  'prisma/migrations/1/migration.sql',
  'apps/api/package.json',
  'apps/api/dist/main.js',
  'apps/api/dist/main.js.map',
  'apps/api/dist/main.d.ts',
  'apps/api/src/main.ts',
  'apps/api/test/a.spec.ts',
  'apps/docs/src/content/docs/a.md',
  'apps/web/package.json',
  'apps/web/.next/BUILD_ID',
  'apps/web/.next/cache/a',
  'apps/web/public/icons/a.svg',
  'apps/web/messages/en.json',
  'apps/web/scripts/copy-map-worker.mjs',
  'apps/web/scripts/make-icons.mjs',
  ...['package.json', '.next/BUILD_ID', 'public/a.svg', 'messages/en.json'].map(
    (file) => `apps/seller/${file}`,
  ),
  'apps/seller/server.mjs',
  'apps/seller/next.config.ts',
  'apps/seller/src/a.ts',
  'apps/web/server.mjs',
  'apps/web/next.config.ts',
  'apps/web/src/a.ts',
  'apps/web/Dockerfile',
  'packages/ui/package.json',
  'packages/ui/src/index.ts',
  'packages/ui/src/index.spec.ts',
  'packages/panel-server/package.json',
  'packages/panel-server/src/index.ts',
  'packages/panel-server/src/testing/client-calls.ts',
  ...['shared-kernel', 'platform-import', 'translation-kit'].flatMap((name) => [
    `packages/${name}/package.json`,
    `packages/${name}/dist/index.js`,
    `packages/${name}/src/index.ts`,
  ]),
  'packages/storefront-e2e/cart.e2e.ts',
];

describe('the files a production image keeps', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'keep-runtime-'));
    for (const file of FILES) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), '{}');
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = (image: string) =>
    spawnSync(process.execPath, [SCRIPT, image, root], { encoding: 'utf8' });
  const kept = () => FILES.filter((file) => existsSync(path.join(root, file)));

  it('keeps the built API, its packages and the configuration, and nothing else', () => {
    expect(run('api').status).toBe(0);
    expect(kept()).toEqual([
      'package.json',
      'node_modules/lib/README.md',
      'config/markets/AU.json',
      'apps/api/package.json',
      'apps/api/dist/main.js',
      'packages/shared-kernel/package.json',
      'packages/shared-kernel/dist/index.js',
      'packages/platform-import/package.json',
      'packages/platform-import/dist/index.js',
      'packages/translation-kit/package.json',
      'packages/translation-kit/dist/index.js',
    ]);
  });

  it('keeps only the schema, the migrations and the check of the roles for the migration step', () => {
    expect(run('migrate').status).toBe(0);
    expect(kept()).toEqual([
      'package.json',
      'pnpm-workspace.yaml',
      'prisma.config.ts',
      'node_modules/lib/README.md',
      'scripts/db/require-roles.sql',
      'prisma/schema/base.prisma',
      'prisma/migrations/1/migration.sql',
    ]);
  });

  it('keeps the built site and the source packages its server reads, without tests', () => {
    expect(run('web').status).toBe(0);
    const left = kept();
    expect(left).toContain('apps/web/.next/BUILD_ID');
    expect(left).toContain('packages/ui/src/index.ts');
    expect(left).toContain('apps/web/scripts/copy-map-worker.mjs');
    expect(left).not.toContain('apps/web/scripts/make-icons.mjs');
    expect(
      left.filter((file) =>
        /spec|testing|docs|design|CLAUDE|PLAYBOOK|cache|apps\/api|Dockerfile/.test(file),
      ),
    ).toEqual([]);
  });

  it('keeps the seller panel, which has no scripts of its own, without the other sites', () => {
    expect(run('seller').status).toBe(0);
    expect(kept().filter((file) => file.startsWith('apps/'))).toEqual([
      'apps/seller/package.json',
      'apps/seller/.next/BUILD_ID',
      'apps/seller/public/a.svg',
      'apps/seller/messages/en.json',
      'apps/seller/server.mjs',
      'apps/seller/next.config.ts',
    ]);
  });

  it('refuses a git checkout, an unknown image and a tree that was not built', () => {
    expect(run('photos').status).not.toBe(0);
    rmSync(path.join(root, 'apps/api/dist'), { recursive: true });
    expect(run('api').stderr).toContain('was the build run before this step?');
    mkdirSync(path.join(root, '.git'));
    expect(run('web').stderr).toContain('is a git checkout');
    expect(kept()).toHaveLength(FILES.length - 3);
  });

  it('is the last step of every production image', () => {
    for (const image of ['api', 'web', 'seller', 'admin'])
      expect(readFileSync(path.join(REPO_ROOT, 'apps', image, 'Dockerfile'), 'utf8')).toContain(
        `keep-runtime-files.mjs ${image} /repo`,
      );
    expect(readFileSync(path.join(REPO_ROOT, 'apps/api/Dockerfile'), 'utf8')).toContain(
      'keep-runtime-files.mjs migrate /repo',
    );
  });
});
