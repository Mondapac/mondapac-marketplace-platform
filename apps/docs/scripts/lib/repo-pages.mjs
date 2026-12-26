// Pages made from files of the repository: environment variables, modules, permissions and the
// list of decision records.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEnvExample } from './env-file.mjs';
import { cellCode, cellName, code, page, plain, table } from './markdown.mjs';
import { REPO, walk } from './repo.mjs';

const read = (path) => readFileSync(join(REPO, path), 'utf8');

const ENV_FILES = [
  ['API, worker and photo worker', '.env.example'],
  ['Seller panel', 'apps/seller/.env.example'],
  ['Admin panel', 'apps/admin/.env.example'],
  ['Buyer site', 'apps/web/.env.example'],
  ['Agent portal', 'apps/agent/.env.example'],
];

export function environmentPage() {
  const parts = ENV_FILES.map(([label, file]) => {
    const rows = readEnvExample(read(file)).map((one) => [
      [cellName(one.name), one.example && `Example: ${cellCode(one.example)}`]
        .filter(Boolean)
        .join('<br>'),
      `${one.optional ? '**Optional.** ' : ''}${plain(one.description)}`,
    ]);
    return `## ${label}\n\nFile: ${code(file)}\n\n${table(['Name', 'Meaning'], rows)}`;
  });
  return {
    file: 'developers/get-started/reference/environment-variables.md',
    text: page(
      {
        title: 'Environment variables',
        description: 'Every setting the apps read from the environment, with its example value.',
      },
      `Each app has an example file with every variable it reads. Copy the file and change the values; never commit the copy.\n\nAn **optional** variable is commented out in the example: without it the app uses its own default, or the feature stays off.\n\n${parts.join('\n\n')}`,
    ),
  };
}

const headingOf = (text) => /^#\s+(.+)$/m.exec(text)?.[1] ?? '';

export function decisionsPage() {
  const rows = readdirSync(join(REPO, 'docs/adr'))
    .filter((name) => /^\d{4}-.*\.md$/.test(name))
    .sort()
    .map((name) => {
      const text = read(`docs/adr/${name}`);
      const status = /\*\*Status:\*\*\s*([A-Za-z]+)/.exec(text)?.[1] ?? '';
      return [
        name.slice(0, 4),
        plain(headingOf(text).replace(/^ADR-\d+:\s*/, '')),
        plain(status),
        cellName(`docs/adr/${name}`),
      ];
    });
  return {
    file: 'developers/architecture/reference/decision-records.md',
    text: page(
      { title: 'Decision records (ADR)', description: 'The decisions that shape the platform.' },
      `An ADR (architecture decision record) says what was decided, why, and what follows from it. A decision changes only through a new record that replaces it.\n\n${table(['No.', 'Decision', 'Status', 'File'], rows)}`,
    ),
  };
}

/** The comment above the line that names a permission key. */
export function commentOfKey(source, key) {
  const at = source.indexOf(`'${key}'`);
  if (at < 0) return '';
  const statement = source.lastIndexOf('export const', at);
  const comment = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*$/.exec(
    source.slice(0, Math.max(statement, 0)),
  );
  return comment ? comment[1].replace(/^\s*\* ?/gm, ' ').trim() : '';
}

export function permissionsPage(permissions) {
  const parts = [...Map.groupBy(permissions, (one) => one.module)].map(([module, list]) => {
    const source = read(`apps/api/src/modules/${module}/contracts/permissions.ts`);
    const rows = list.map((one) => [
      cellName(one.key),
      one.scope === 'platform' ? 'admin' : one.scope,
      `${one.protected ? '**Protected.** ' : ''}${plain(commentOfKey(source, one.key))}`.trim(),
    ]);
    return `## ${module}\n\n${table(['Permission', 'Panel', 'What it allows'], rows)}`;
  });
  return {
    file: 'developers/architecture/reference/permissions.md',
    text: page(
      { title: 'Permissions', description: 'Every permission of the admin and seller panels.' },
      `A role is a set of permissions. A **protected** permission can be put in a role only by somebody who holds the highest role of that panel (Platform Administrator or Seller Owner).\n\n${parts.join('\n\n')}`,
    ),
  };
}

export const moduleNames = () =>
  readdirSync(join(REPO, 'apps/api/src/modules'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

export function modulesPage({ openApi, permissions }) {
  const addresses = new Map();
  for (const item of Object.values(openApi.paths))
    for (const operation of Object.values(item))
      for (const tag of operation?.tags ?? []) addresses.set(tag, (addresses.get(tag) ?? 0) + 1);
  const rows = moduleNames().map((name) => {
    const schema = `prisma/schema/${name}.prisma`;
    const tables = existsSync(join(REPO, schema))
      ? (read(schema).match(/^model /gm)?.length ?? 0)
      : 0;
    const uses = new Set();
    for (const file of walk(join(REPO, 'apps/api/src/modules', name))) {
      if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
      for (const [, other] of readFileSync(file, 'utf8').matchAll(
        /from '(?:\.\.\/)+([a-z-]+)(?:\/index)?'/g,
      ))
        if (other !== name && moduleNamesSet().has(other)) uses.add(other);
    }
    return [
      cellName(name),
      String(tables),
      String(addresses.get(name) ?? 0),
      String(permissions.filter((one) => one.module === name).length),
      [...uses].sort().join(', ') || 'none',
    ];
  });
  return {
    file: 'developers/architecture/reference/modules.md',
    text: page(
      { title: 'Modules', description: 'The modules of the API and what each one uses.' },
      `The API is one application made of ${rows.length} modules. Each module is a folder in ${code('apps/api/src/modules')} and owns its tables. A module uses another one only through that module's ${code('index.ts')}.\n\n${table(['Module', 'Tables', 'API addresses', 'Permissions', 'Uses'], rows)}`,
    ),
  };
}

let names;
const moduleNamesSet = () => (names ??= new Set(moduleNames()));
