// Reads facts out of the built API (apps/api/dist) without a database: Nest's preview mode builds
// the module graph and creates no provider. Run by generate.mjs in a process of its own with an
// almost empty environment, so no secret or setting of this machine can reach a page.
const { existsSync, readdirSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');

const api = resolve(__dirname, '../../../api');
const fromApi = createRequire(join(api, 'package.json'));
fromApi('reflect-metadata');
const { NestFactory } = fromApi('@nestjs/core');
const { AppModule } = require(join(api, 'dist/app.module'));
const { buildOpenApiDocument } = require(join(api, 'dist/openapi'));

/** Every permission the modules declare, in the order of their files. */
function permissions() {
  const modules = join(api, 'dist/modules');
  return readdirSync(modules).flatMap((name) => {
    const file = join(modules, name, 'contracts/permissions.js');
    if (!existsSync(file)) return [];
    return Object.values(require(file))
      .filter((value) => Array.isArray(value?.declarations))
      .flatMap((catalogue) =>
        catalogue.declarations.map((one) => ({
          module: catalogue.module,
          key: one.key,
          scope: one.scope,
          protected: one.protected,
        })),
      );
  });
}

async function main() {
  const app = await NestFactory.create(AppModule.register({}), {
    preview: true,
    abortOnError: false,
    logger: ['error'],
  });
  writeFileSync(
    process.argv[2],
    JSON.stringify({ openApi: buildOpenApiDocument(app), permissions: permissions() }),
  );
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
