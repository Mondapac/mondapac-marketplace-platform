import type { HelpRegistry } from '../help/help-resolve.ts';

// A panel page carries only its own texts (docs/design/panel-messages.md): the server takes the
// parts a route needs out of the whole catalogue, and the browser adds them to the parts it has.

/** Texts by section, as next-intl reads them: objects of objects, with texts and lists at the end. */
export type MessageTree = Readonly<Record<string, unknown>>;

const isTree = (value: unknown): value is MessageTree =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Both parts together, section by section. Neither is changed; the second wins on a clash. */
export function mergeMessages(one: MessageTree, other: MessageTree): MessageTree {
  const merged: Record<string, unknown> = { ...one };
  for (const [key, value] of Object.entries(other)) {
    const present = merged[key];
    merged[key] = isTree(present) && isTree(value) ? mergeMessages(present, value) : value;
  }
  return merged;
}

/** The sections and texts at the given paths (`orders.list`), in their place. Unknown paths are left out. */
export function pickMessages(messages: MessageTree, paths: readonly string[]): MessageTree {
  let picked: MessageTree = {};
  for (const path of paths) {
    const keys = path.split('.');
    let value: unknown = messages;
    for (const key of keys)
      value = isTree(value) && Object.hasOwn(value, key) ? value[key] : undefined;
    if (value === undefined) continue;
    picked = mergeMessages(
      picked,
      keys.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as MessageTree,
    );
  }
  return picked;
}

/**
 * The paths of the Help texts that go with each folder of `app/`: a text goes to the deepest folder
 * of the list that holds its page. `shell` is the folder of the pages with the panel's frame.
 */
export function helpPathsByFolder(
  registry: HelpRegistry,
  folders: readonly string[],
  shell: string,
): ReadonlyMap<string, readonly string[]> {
  const paths = new Map<string, Set<string>>();
  const add = (route: string, path: string) => {
    const page = route === '/' ? shell : shell + route;
    let owner = shell;
    for (const folder of folders)
      if (folder.length > owner.length && `${page}/`.startsWith(`${folder}/`)) owner = folder;
    const own = paths.get(owner) ?? new Set();
    paths.set(owner, own.add(path));
  };
  for (const { route, slug } of registry.pages) add(route, `help.pages.${slug}`);
  for (const { routes, slug } of registry.tabbed)
    for (const route of routes) add(route, `help.tabbed.${slug}`);
  return new Map([...paths].map(([folder, own]) => [folder, [...own]]));
}
