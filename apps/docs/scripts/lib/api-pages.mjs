// Turns the OpenAPI document of the API into pages: one page for each module and kind of caller,
// split again by the next part of the address when it would be too long to read.
import { breakable, cellCode, cellName, code, page, plain, table } from './markdown.mjs';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const LONG_PAGE = 70;
/** Headers of every request; the page "Overview" explains them once. */
const COMMON_HEADERS = new Set(['x-market-id', 'x-client-address']);

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const words = (text) => text.replace(/-/g, ' ').replace(/^./, (first) => first.toUpperCase());

function callerOf(path) {
  const second = path.split('/')[2];
  if (second === 'admin') return { id: 'admin', label: 'admin' };
  if (second === 'seller') return { id: 'seller', label: 'seller' };
  if (second === 'agent') return { id: 'agent', label: 'agent' };
  return { id: 'site', label: 'site and own account' };
}

export function groupOperations(document) {
  const groups = new Map();
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of METHODS) {
      const operation = item[method];
      if (!operation) continue;
      const tag = operation.tags?.[0] ?? 'other';
      const caller = callerOf(path);
      const id = `${slug(tag)}/${caller.id}`;
      const group = groups.get(id) ?? { id, tag, caller, operations: [] };
      group.operations.push({ method: method.toUpperCase(), path, operation });
      groups.set(id, group);
    }
  }
  return [...groups.values()].flatMap(split);
}

function split(group) {
  const title = `${words(group.tag)}: ${group.caller.label}`;
  if (group.operations.length <= LONG_PAGE) return [{ ...group, title }];
  const parts = Map.groupBy(group.operations, ({ path }) => path.split('/')[3] ?? '');
  const rest = [];
  const pages = [];
  for (const [part, operations] of parts) {
    if (operations.length < 6) rest.push(...operations);
    else
      pages.push({
        ...group,
        id: `${group.id}-${slug(part)}`,
        title: `${title}, ${part}`,
        operations,
      });
  }
  if (rest.length > 0)
    pages.push({ ...group, id: `${group.id}-other`, title: `${title}, other`, operations: rest });
  return pages;
}

const nameOf = (ref) => ref.split('/').at(-1);

export function typeOf(schema) {
  if (!schema) return '';
  if (schema.$ref) return nameOf(schema.$ref);
  const choice = schema.oneOf ?? schema.anyOf ?? schema.allOf;
  if (choice) return choice.map(typeOf).join(schema.allOf ? ' and ' : ' or ');
  if (schema.type === 'array') return `list of ${typeOf(schema.items) || 'values'}`;
  const type = Array.isArray(schema.type) ? schema.type.join(' or ') : (schema.type ?? '');
  return schema.nullable ? `${type || 'value'} or null` : type;
}

const refsOf = (schema) => {
  if (!schema) return [];
  if (schema.$ref) return [nameOf(schema.$ref)];
  return [
    ...(schema.oneOf ?? schema.anyOf ?? schema.allOf ?? []).flatMap(refsOf),
    ...(schema.items ? refsOf(schema.items) : []),
  ];
};

const allowed = (schema) => {
  const values = schema?.enum ?? schema?.items?.enum;
  return values ? ` One of: ${values.map((value) => cellCode(value)).join(', ')}.` : '';
};

function fields(schema) {
  const required = new Set(schema.required ?? []);
  return table(
    ['Field', 'Type', 'Required', 'Meaning'],
    Object.entries(schema.properties).map(([name, field]) => [
      cellName(name),
      breakable(plain(typeOf(field))),
      required.has(name) ? 'yes' : 'no',
      `${plain(field.description)}${allowed(field)}`.trim(),
    ]),
  );
}

/** A schema and the ones it names, one level at a time, each once. */
function schemaBlock(schema, schemas, heading) {
  const queue = refsOf(schema);
  const seen = new Set(queue);
  const blocks = [];
  if (schema?.properties) blocks.push(fields(schema));
  for (const name of queue) {
    const found = schemas[name];
    if (!found?.properties) continue;
    blocks.push(`**${plain(name)}**\n\n${fields(found)}`);
    for (const next of Object.values(found.properties).flatMap(refsOf)) {
      if (!seen.has(next) && seen.size < 12) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  if (blocks.length === 0) return '';
  return `<details><summary>${heading}</summary>\n\n${blocks.join('\n\n')}\n\n</details>`;
}

const contentSchema = (content) => content && Object.values(content)[0]?.schema;

function operationBlock({ method, path, operation }, schemas) {
  const parameters = (operation.parameters ?? []).filter((one) => !COMMON_HEADERS.has(one.name));
  const answers = Object.entries(operation.responses ?? {});
  const success = answers.find(([status]) => status.startsWith('2'));
  return [
    `### ${plain(operation.summary || path)}`,
    `${code(`${method} ${path}`)}`,
    plain(operation.description),
    parameters.length > 0 &&
      table(
        ['Parameter', 'In', 'Required', 'Meaning'],
        parameters.map((one) => [
          cellName(one.name),
          one.in,
          one.required ? 'yes' : 'no',
          `${plain(one.description)}${allowed(one.schema)}`.trim(),
        ]),
      ),
    schemaBlock(contentSchema(operation.requestBody?.content), schemas, 'Request body'),
    success && schemaBlock(contentSchema(success[1].content), schemas, 'Answer'),
    answers.length > 0 &&
      table(
        ['Status', 'When'],
        answers.map(([status, answer]) => [status, plain(answer.description) || 'Done']),
      ),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function apiPages(document) {
  const schemas = document.components?.schemas ?? {};
  return groupOperations(document)
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((group, index) => ({
      file: `api/reference/${group.id}.md`,
      text: page(
        {
          title: group.title,
          description: `${group.operations.length} addresses of the ${group.tag} module.`,
          order: index + 1,
        },
        group.operations.map((operation) => operationBlock(operation, schemas)).join('\n\n'),
      ),
    }));
}
