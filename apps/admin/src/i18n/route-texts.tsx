import 'server-only';
import { helpPathsByFolder, pickMessages } from '@mondapac/ui';
import { getMessages } from 'next-intl/server';
import type { ReactNode } from 'react';
import { HELP_REGISTRY } from '../help/help-registry.ts';
import { AddedTexts } from './added-texts.tsx';
import TEXTS from './route-texts.json';

/** A folder of `app/` whose layout sends texts; '' is `app/` itself. */
export type TextsFolder = keyof typeof TEXTS;

const HELP = helpPathsByFolder(HELP_REGISTRY, Object.keys(TEXTS), '(shell)');

/** The texts of one folder, out of the whole catalogue (docs/design/panel-messages.md). */
export async function textsOf(folder: TextsFolder) {
  return pickMessages(await getMessages(), [...TEXTS[folder], ...(HELP.get(folder) ?? [])]);
}

/** Put in the layout of a folder: its pages get the texts listed for it in route-texts.json. */
export async function RouteTexts({
  folder,
  children,
}: {
  readonly folder: TextsFolder;
  readonly children: ReactNode;
}) {
  return <AddedTexts messages={await textsOf(folder)}>{children}</AddedTexts>;
}
