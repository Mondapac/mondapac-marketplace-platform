'use client';

import { Banner, Button, Dialog, RadioGroup, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import { textCode } from './menu-document.ts';
import { errorText, type MenuTranslate } from './menu-tools.ts';
import {
  MENUS_API_PATH,
  MENUS_PATH,
  menuApiPath,
  type MenuRow,
  type MenuView,
} from './menu-types.ts';

/** The API's own limit of a menu's name; the list does not answer it. */
const NAME_MAX = 80;
export type MenuRef = Pick<MenuRow, 'id' | 'name' | 'version'>;

/** The codes that mean the menu changed under the admin: the page is read again. */
export const STALE_CODES: ReadonlySet<string> = new Set([
  'storefront.conflict',
  'storefront.mega-menu-not-found',
  'storefront.version-not-found',
]);

export function problemText(problem: DocumentProblem, t: MenuTranslate): string {
  if (problem.status === 403) return t('refused.denied');
  if (problem.status === 413) return t('refused.too-large');
  switch (problem.code) {
    case 'storefront.conflict':
      return t('refused.conflict');
    case 'storefront.mega-menu-not-found':
      return t('refused.gone');
    case 'storefront.version-not-found':
      return t('refused.version-gone');
    case 'storefront.mega-menus-full':
      return t('refused.full');
    case 'storefront.mega-menu-version-limit':
      return t('refused.version-limit');
    case 'storefront.mega-menu-is-default':
      return t('refused.is-default');
    case 'storefront.mega-menu-in-use':
      return t('refused.in-use');
    case 'storefront.nothing-to-publish':
      return t('publish.nothing');
    case 'storefront.mega-menu-incomplete':
      return t('refused.incomplete');
    case 'network':
      return t('refused.network');
    default:
      return t('refused.other');
  }
}

/** One command in a dialog: the refusal, and Reload in place of the verb when the menu moved on. */
export function CommandDialog({
  title,
  confirm,
  destructive = false,
  form = false,
  pending,
  problem,
  onConfirm,
  onClose,
  children,
}: {
  readonly title: string;
  readonly confirm: string;
  readonly destructive?: boolean;
  /** The dialog asks for a value: Enter confirms and the first field takes the focus. */
  readonly form?: boolean;
  readonly pending: boolean;
  readonly problem: DocumentProblem | null;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations('content.mega-menus');
  const router = useRouter();
  const cancel = useRef<HTMLButtonElement>(null);
  const stale = problem !== null && STALE_CODES.has(problem.code);
  const refusal =
    problem === null || problem.code === 'validation.failed' ? null : (
      <Banner tone="critical">{problemText(problem, t)}</Banner>
    );
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      {...(form ? {} : { initialFocus: cancel })}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {stale ? (
            <Button
              onClick={() => {
                onClose();
                router.refresh();
              }}
            >
              {t('reload')}
            </Button>
          ) : (
            <Button
              variant={destructive ? 'destructive-solid' : 'primary'}
              loading={pending}
              onClick={onConfirm}
            >
              {confirm}
            </Button>
          )}
        </>
      }
    >
      {form ? (
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (!stale) onConfirm();
          }}
        >
          {refusal}
          {children}
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          {refusal}
          {children}
        </div>
      )}
    </Dialog>
  );
}

function NameField({
  value,
  tried,
  serverError,
  onChange,
}: {
  readonly value: string;
  readonly tried: boolean;
  readonly serverError: boolean;
  readonly onChange: (name: string) => void;
}) {
  const t = useTranslations('content.mega-menus');
  const code = textCode(value, NAME_MAX);
  return (
    <TextField
      label={t('name.label')}
      value={value}
      autoComplete="off"
      help={t('name.help', { max: NAME_MAX })}
      error={
        tried
          ? (errorText(t, code, NAME_MAX) ?? (serverError ? t('error.invalid') : undefined))
          : undefined
      }
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

type Start = 'empty' | 'copy' | 'categories';

/**
 * A new menu, or (with `source`) a copy of one. It opens in the editor as a draft; buyers see
 * nothing. Empty comes first: a mega menu usually starts from topics, the categories are in Browse
 * products (john, 23 Dec 2026).
 */
export function CreateMenuDialog({
  source,
  menus,
  csrfToken,
  onClose,
}: {
  readonly source?: Pick<MenuRow, 'id' | 'name'> | undefined;
  /** The menus to offer as a start. */
  readonly menus: readonly Pick<MenuRow, 'id' | 'name'>[];
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const router = useRouter();
  const command = useDocumentCommand<MenuView>(csrfToken);
  const [name, setName] = useState(
    source === undefined
      ? ''
      : [...t('create.copy-name', { name: source.name })].slice(0, NAME_MAX).join(''),
  );
  const [start, setStart] = useState<Start>(source === undefined ? 'empty' : 'copy');
  const [from, setFrom] = useState(source?.id ?? menus[0]?.id ?? '');
  const [tried, setTried] = useState(false);
  const [opening, setOpening] = useState(false);

  async function create() {
    setTried(true);
    if (textCode(name, NAME_MAX) !== null) return;
    const result = await command.run('POST', MENUS_API_PATH, {
      name: name.trim(),
      start: start === 'copy' ? { kind: 'copy', menuId: from } : { kind: start },
    });
    if (result === null || !result.ok) return;
    // The dialog stays busy until the editor opens, so a second press makes no second menu.
    setOpening(true);
    router.push(`${MENUS_PATH}/${result.view.id}`);
  }

  return (
    <CommandDialog
      form
      title={
        source === undefined ? t('create.title') : t('create.copy-title', { name: source.name })
      }
      confirm={source === undefined ? t('create.confirm') : t('create.copy-confirm')}
      pending={command.pending || opening}
      problem={command.problem}
      onConfirm={() => void create()}
      onClose={onClose}
    >
      <NameField
        value={name}
        tried={tried}
        serverError={command.problem?.code === 'validation.failed'}
        onChange={setName}
      />
      {source === undefined ? (
        <RadioGroup
          legend={t('create.start')}
          name="menu-start"
          value={start}
          options={(['empty', 'copy', 'categories'] as const)
            .filter((kind) => kind !== 'copy' || menus.length > 0)
            .map((kind) => ({
              value: kind,
              label: t(`create.${kind}`),
              help: t(`create.${kind}-help`),
            }))}
          onChange={(next) => setStart(next as Start)}
        />
      ) : null}
      {source === undefined && start === 'copy' ? (
        <Select
          label={t('create.from')}
          value={from}
          options={menus.map((menu) => ({ value: menu.id, label: menu.name }))}
          onChange={(event) => setFrom(event.target.value)}
        />
      ) : null}
    </CommandDialog>
  );
}

export function RenameMenuDialog({
  menu,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly menu: MenuRef;
  readonly csrfToken: string;
  readonly onDone: (name: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const command = useDocumentCommand<MenuView>(csrfToken);
  const [name, setName] = useState(menu.name);
  const [tried, setTried] = useState(false);
  async function rename() {
    setTried(true);
    if (textCode(name, NAME_MAX) !== null) return;
    const result = await command.run('PUT', `${menuApiPath(menu.id)}/name`, { name: name.trim() });
    if (result?.ok === true) onDone(result.view.name);
  }
  return (
    <CommandDialog
      form
      title={t('rename.title')}
      confirm={t('rename.confirm')}
      pending={command.pending}
      problem={command.problem}
      onConfirm={() => void rename()}
      onClose={onClose}
    >
      <NameField
        value={name}
        tried={tried}
        serverError={command.problem?.code === 'validation.failed'}
        onChange={setName}
      />
    </CommandDialog>
  );
}

export function ArchiveMenuDialog({
  menu,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly menu: MenuRef;
  readonly csrfToken: string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const command = useDocumentCommand<null>(csrfToken);
  async function archive() {
    const result = await command.run('POST', `${menuApiPath(menu.id)}/archive`, {
      expectedVersion: menu.version,
    });
    if (result?.ok === true) onDone();
  }
  return (
    <CommandDialog
      destructive
      title={t('archive.title', { name: menu.name })}
      confirm={t('archive.confirm')}
      pending={command.pending}
      problem={command.problem}
      onConfirm={() => void archive()}
      onClose={onClose}
    >
      <p className="m-0">{t('archive.body')}</p>
    </CommandDialog>
  );
}
