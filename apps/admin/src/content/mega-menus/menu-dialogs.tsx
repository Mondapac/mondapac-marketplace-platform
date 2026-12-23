'use client';

import { Banner, Button, Dialog, RadioGroup, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../api/client.ts';
import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import { textCode } from './menu-document.ts';
import {
  MENU_PAGES_API_PATH,
  MENU_SETTINGS_API_PATH,
  type MenuPages,
  type MenuSettings,
} from './menu-settings-types.ts';
import { errorText, type MenuTranslate } from './menu-tools.ts';
import {
  MENUS_API_PATH,
  MENUS_PATH,
  menuApiPath,
  type MenuList,
  type MenuRow,
  type MenuView,
} from './menu-types.ts';
import { usePageNames } from './use-page-names.ts';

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
    case 'storefront.mega-menu-pages-full':
      return t('refused.pages-full');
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

/** The confirmation names up to this many pages. */
const PAGES_NAMED = 10;

/**
 * Archives a menu. A menu that pages were given to names them first; those pages follow the default
 * menu again. The version those pages were read at goes with the request, so a page that is given to
 * the menu meanwhile stops it.
 */
export function ArchiveMenuDialog({
  menu,
  canEdit,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly menu: MenuRef;
  /** The names of pages that are not live need the edit key. */
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const command = useDocumentCommand<null>(csrfToken);
  const [pages, setPages] = useState<MenuPages | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void callApi<MenuPages>('GET', `${MENU_PAGES_API_PATH}?menuId=${menu.id}`).then((result) => {
      if (live) setPages(result.ok ? result.body : 'failed');
    });
    return () => {
      live = false;
    };
  }, [menu.id, attempt]);
  const readAgain = () => {
    command.reset();
    setPages('loading');
    setAttempt((n) => n + 1);
  };
  const rows = typeof pages === 'string' ? [] : pages.items;
  const names = usePageNames(rows, canEdit);

  async function archive() {
    if (typeof pages === 'string') {
      if (pages === 'failed') readAgain();
      return;
    }
    const result = await command.run('POST', `${menuApiPath(menu.id)}/archive`, {
      expectedVersion: menu.version,
      ...(pages.items.length === 0 ? {} : { settingsVersion: pages.version }),
    });
    if (result?.ok === true) onDone();
  }
  // The menu was given to a page after the pages were read: read them again before the next press.
  const outdated = command.problem?.code === 'storefront.mega-menu-in-use';
  return (
    <CommandDialog
      destructive
      title={t('archive.title', { name: menu.name })}
      confirm={pages === 'failed' || outdated ? t('archive.read-again') : t('archive.confirm')}
      pending={command.pending || pages === 'loading'}
      problem={command.problem}
      onConfirm={() => (outdated ? readAgain() : void archive())}
      onClose={onClose}
    >
      {pages === 'failed' ? <Banner tone="critical">{t('archive.pages-failed')}</Banner> : null}
      <p className="m-0">{t('archive.body')}</p>
      {rows.length === 0 ? null : (
        <div>
          <p className="m-0">{t('archive.pages', { count: rows.length })}</p>
          <ul className="m-0 list-disc ps-5">
            {rows.slice(0, PAGES_NAMED).map((row) => (
              <li key={row.target} className="break-words">
                {names.nameOf(row)}
              </li>
            ))}
            {rows.length > PAGES_NAMED ? (
              <li>{t('shown-on.and-more', { count: rows.length - PAGES_NAMED })}</li>
            ) : null}
          </ul>
        </div>
      )}
    </CommandDialog>
  );
}

/** Makes a published menu the default, at once; the switch stays as it is. */
export function MakeDefaultDialog({
  menu,
  current,
  settings,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly menu: Pick<MenuRow, 'id' | 'name'>;
  /** The name of the default menu until now, if any. */
  readonly current: string | null;
  readonly settings: MenuList['settings'];
  readonly csrfToken: string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const command = useDocumentCommand<MenuSettings>(csrfToken);
  async function save() {
    const result = await command.run('PUT', MENU_SETTINGS_API_PATH, {
      expectedVersion: settings.version,
      enabled: settings.enabled,
      defaultMenuId: menu.id,
    });
    if (result?.ok === true) onDone();
  }
  return (
    <CommandDialog
      title={t('make-default.title', { name: menu.name })}
      confirm={t('make-default.confirm')}
      pending={command.pending}
      problem={
        // The only field this sends is the menu: it was archived meanwhile.
        command.problem?.code === 'validation.failed'
          ? { ...command.problem, code: 'storefront.mega-menu-not-found' }
          : command.problem
      }
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <p className="m-0">
        {current === null
          ? t('make-default.body-first')
          : t('make-default.body', { name: current })}{' '}
        {t(settings.enabled ? 'make-default.at-once' : 'make-default.off')}
      </p>
    </CommandDialog>
  );
}
