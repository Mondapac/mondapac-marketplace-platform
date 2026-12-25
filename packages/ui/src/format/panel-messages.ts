import { createRequire } from 'node:module';
import path from 'node:path';

// For a panel's next.config.ts only: puts icu-messages.ts in the place of next-intl's message
// formatter, so numbers inside translated texts follow the panels' one number format.

interface WebpackConfig {
  resolve: { alias: Record<string, string> };
}
interface Config {
  readonly turbopack?: { readonly resolveAlias?: object };
  readonly webpack?: unknown;
}

export interface PanelMessageOptions {
  /** Text values in a right-to-left sentence keep their own order (icu-messages-isolated.ts). */
  readonly isolateValues?: boolean;
}

/** The two module names and the files they stand for, for a panel in `appDir`. */
export function panelMessageAliases(
  appDir: string,
  { isolateValues = false }: PanelMessageOptions = {},
): Record<string, string> {
  const fromApp = createRequire(path.join(appDir, 'package.json'));
  // use-intl is next-intl's own dependency, so it is found from there.
  const original = createRequire(fromApp.resolve('next-intl')).resolve('use-intl/format-message');
  return {
    'use-intl/format-message': fromApp.resolve(
      isolateValues ? '@mondapac/ui/icu-messages-isolated' : '@mondapac/ui/icu-messages',
    ),
    // `require` finds the production build; the dev server keeps next-intl's own dev messages.
    'use-intl-format-message':
      process.env.NODE_ENV === 'development'
        ? original.replace(`${path.sep}production${path.sep}`, `${path.sep}development${path.sep}`)
        : original,
  };
}

export function withPanelMessages<T extends Config>(
  config: T,
  appDir = process.cwd(),
  options: PanelMessageOptions = {},
): T {
  const aliases = panelMessageAliases(appDir, options);
  // Turbopack takes paths relative to the app, webpack absolute ones.
  const relative = Object.fromEntries(
    Object.entries(aliases).map(([name, file]) => {
      const to = path.relative(appDir, file).split(path.sep).join('/');
      return [name, to.startsWith('.') ? to : `./${to}`];
    }),
  );
  const webpack = config.webpack as
    ((own: WebpackConfig, context: unknown) => WebpackConfig) | null | undefined;
  return {
    ...config,
    turbopack: {
      ...config.turbopack,
      resolveAlias: { ...config.turbopack?.resolveAlias, ...relative },
    },
    webpack: (own: WebpackConfig, context: unknown) => {
      Object.assign(own.resolve.alias, aliases);
      return webpack?.(own, context) ?? own;
    },
  };
}
