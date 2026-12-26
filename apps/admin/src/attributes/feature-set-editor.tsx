'use client';

import {
  Badge,
  Banner,
  Button,
  EmptyState,
  IconButton,
  Icon,
  Menu,
  PageHeader,
  SaveBar,
  SearchSelect,
  Select,
  TextField,
  useUnsavedChangesGuard,
  type MenuItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { callApi } from '../api/client.ts';
import { SellerFormPreview } from './seller-form-preview.tsx';
import { loadActiveAttributes } from './load-active-attributes.ts';
import {
  DragFrame,
  DragHandle,
  RowList,
  useGroupDrag,
  useRowDrag,
  type DragWords,
} from './feature-set-dnd.tsx';
import { COLUMNS, FeatureSetRow, type RowAction } from './feature-set-rows.tsx';
import {
  addEntry,
  addGroup,
  codesOf,
  fromDetail,
  isCore,
  isDirty,
  isLevelLocked,
  moveEntry,
  moveEntryToEdge,
  moveEntryTo,
  moveEntryToGroup,
  moveGroup,
  moveGroupTo,
  removeEntry,
  removeGroup,
  removedMaterial,
  renameGroup,
  setLevel,
  tightened,
  toRequest,
  type EditorState,
} from './feature-set-editor-model.ts';
import {
  API_FEATURE_SETS,
  FEATURE_SETS_PATH,
  attributePath,
  directionOf,
  languageName,
  textIn,
  type AttributePage,
  type FeatureSetDetail,
  type RequirementLevel,
} from './types.ts';
import { listText, partsText } from '../shared/intl.ts';

/** The key under `attributes.feature-sets.editor.error` for a refused save. */
function errorKey(code: string, status: number): string {
  if (code === 'feature-set.stale') return 'stale';
  if (code === 'feature-set.material-removal-needs-request') return 'material-removal';
  if (code === 'validation.failed') return 'invalid';
  if (code === 'attribute-family.attribute-retired') return 'retired';
  if (code.startsWith('feature-set.') || code.startsWith('attribute-definition.')) return 'refused';
  return status === 0 || status >= 500 ? 'unavailable' : 'unknown';
}

function slug(text: string, taken: ReadonlySet<string>): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  let code = base === '' ? 'group' : base;
  for (let n = 2; taken.has(code); n += 1) code = `${base === '' ? 'group' : base}-${n}`;
  return code;
}

/** Back to the list: the browser's own Back when the admin came from it, so its search stays. */
function backToList(event: React.MouseEvent) {
  try {
    if (
      document.referrer !== '' &&
      new URL(document.referrer).pathname === FEATURE_SETS_PATH &&
      window.history.length > 1
    ) {
      event.preventDefault();
      window.history.back();
    }
  } catch {
    // The link itself goes to the list.
  }
}

/** A row of a group that can be moved: it carries its drag parts to the row markup. */
function SortableRow(props: Omit<Parameters<typeof FeatureSetRow>[0], 'drag'> & { group: string }) {
  const { group, ...row } = props;
  const drag = useRowDrag(row.entry.code, group);
  return <FeatureSetRow {...row} drag={drag} />;
}

/** One group section; a movable group has a grip in its header. */
function GroupSection({
  code,
  core,
  label,
  grip,
  children,
}: {
  readonly code: string;
  readonly core: boolean;
  readonly label: string;
  readonly grip: string;
  readonly children: (handle: React.ReactNode) => React.ReactNode;
}) {
  const drag = useGroupDrag(code, core);
  return (
    <section
      ref={drag.setNodeRef}
      style={drag.style}
      aria-label={label}
      className={`flex min-w-0 flex-col rounded-lg border border-line bg-surface ${
        drag.dragging ? 'relative z-10 opacity-60 shadow-md' : ''
      }`}
    >
      {children(core ? null : <DragHandle drag={drag} label={grip} />)}
    </section>
  );
}

/**
 * The feature set editor (attributes A4, screen 01) on its own full-width page: the set's names per
 * language, its groups (the core group first and fixed), each a table with one attribute per row,
 * each Required, Recommended or Optional. One save sends the whole set with the version read; the
 * API checks every rule again.
 */
export function FeatureSetEditor({
  detail,
  csrfToken,
  onSaved,
}: {
  readonly detail: FeatureSetDetail;
  readonly csrfToken: string;
  readonly onSaved: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('attributes.feature-sets.editor');
  const ta = useTranslations('attributes');
  const tr = useTranslations();
  const removal = useConfirmRemove();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const { locales } = detail;
  const initial = useMemo(() => fromDetail(detail), [detail]);
  const [state, setState] = useState<EditorState>(initial);
  const [locale, setLocale] = useState(locales.default);
  const [failure, setFailure] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<AttributePage['items']>([]);
  const [listFailed, setListFailed] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [newGroup, setNewGroup] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const root = useRef<HTMLDivElement>(null);
  // Where focus goes after the next render: a CSS selector inside the editor.
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadActiveAttributes().then((result) => {
      if (!live) return;
      setLoadingList(false);
      if (result.ok) setCandidates(result.items);
      else setListFailed(true);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const selector = focusNext.current;
    if (selector === null) return;
    focusNext.current = null;
    root.current?.querySelector<HTMLElement>(selector)?.focus();
  });

  const dirty = isDirty(initial, state);
  const tight = tightened(initial, state);
  const material = removedMaterial(initial, state);
  const held = codesOf(state);
  const language = languageName(locale, locales.supported, pageLocale);
  const defaultName = state.names[locales.default] ?? '';
  const missingNames = locales.supported.filter((tag) => (state.names[tag] ?? '').trim() === '');
  const setName = textIn(detail.names ?? null, pageLocale, detail.code);
  const pageTitle = t('title', { name: setName });
  const coreCodes = new Set(
    state.groups.filter(isCore).flatMap((group) => group.entries.map((entry) => entry.code)),
  );

  // Leaving with an unsaved set asks first (the dialog the settings pages use).
  const guard = useUnsavedChangesGuard(
    dirty,
    {
      title: tr('settings.leave.title'),
      message: (info) => tr('settings.leave.message', { count: info.count, page: info.page }),
      stay: tr('settings.leave.stay'),
      leave: tr('settings.leave.leave'),
    },
    { count: 1, page: pageTitle },
  );

  const nameOf = (code: string, names: Parameters<typeof textIn>[0]) =>
    textIn(names, pageLocale, code);
  const groupName = (g: number) => {
    const group = state.groups[g];
    return group === undefined ? '' : nameOf(group.groupCode, group.names);
  };

  function addNewGroup() {
    const name = newGroup.trim();
    if (name === '') return;
    const code = slug(name, new Set(state.groups.map((group) => group.groupCode)));
    setState(addGroup(state, code, { [locales.default]: name }));
    setNewGroup('');
  }

  function discard() {
    setState(initial);
    setNewGroup('');
    setFailure(null);
  }

  async function save() {
    if (busy.current) return;
    setFailure(null);
    if (defaultName.trim() === '') {
      setFailure('name-required');
      return;
    }
    busy.current = true;
    setPending(true);
    const result = await callApi<unknown>(
      'PUT',
      `${API_FEATURE_SETS}/${encodeURIComponent(detail.id)}`,
      toRequest(state, detail.version ?? 0),
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onSaved();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setFailure(errorKey(result.failure.code, result.failure.status));
  }

  /** Moves one place: focus stays on the button pressed, and a reader hears where the row went. */
  function step(g: number, e: number, by: -1 | 1) {
    const group = state.groups[g];
    const entry = group?.entries[e];
    if (group === undefined || entry === undefined) return;
    setState(moveEntry(state, g, e, by));
    focusNext.current = `[data-row="${entry.code}"] [data-move="${by === -1 ? 'up' : 'down'}"]`;
    setAnnouncement(
      t('moved', {
        attribute: nameOf(entry.code, entry.names),
        place: e + by + 1,
        total: group.entries.length,
      }),
    );
  }

  function edge(g: number, e: number, to: 'top' | 'bottom') {
    const group = state.groups[g];
    const entry = group?.entries[e];
    if (group === undefined || entry === undefined) return;
    setState(moveEntryToEdge(state, g, e, to));
    focusNext.current = `[data-row="${entry.code}"] [role="radio"][aria-checked="true"], [data-row="${entry.code}"] button`;
    setAnnouncement(
      t('moved', {
        attribute: nameOf(entry.code, entry.names),
        place: to === 'top' ? 1 : group.entries.length,
        total: group.entries.length,
      }),
    );
  }

  function toGroup(g: number, e: number, target: number) {
    const entry = state.groups[g]?.entries[e];
    if (entry === undefined) return;
    setState(moveEntryToGroup(state, g, e, target));
    focusNext.current = `[data-row="${entry.code}"] [role="radio"][aria-checked="true"], [data-row="${entry.code}"] button`;
    setAnnouncement(
      t('moved-group', { attribute: nameOf(entry.code, entry.names), group: groupName(target) }),
    );
  }

  function remove(g: number, e: number) {
    const group = state.groups[g];
    const entry = group?.entries[e];
    if (group === undefined || entry === undefined) return;
    const next = group.entries[e + 1] ?? group.entries[e - 1];
    setState(removeEntry(state, g, e));
    focusNext.current =
      next === undefined
        ? `[data-add="${group.groupCode}"] button`
        : `[data-row="${next.code}"] [role="radio"][aria-checked="true"], [data-row="${next.code}"] button`;
    setAnnouncement(t('removed', { attribute: nameOf(entry.code, entry.names) }));
  }

  const placeWords = (code: string, group: string, index: number) => {
    const target = state.groups.find((g) => g.groupCode === group);
    const entry = state.groups.flatMap((g) => g.entries).find((e) => e.code === code);
    const total = target?.entries.some((e) => e.code === code)
      ? target.entries.length
      : (target?.entries.length ?? 0) + 1;
    return {
      attribute: entry === undefined ? code : nameOf(code, entry.names),
      group: target === undefined ? group : nameOf(target.groupCode, target.names),
      place: index + 1,
      total,
      same: target?.entries.some((e) => e.code === code) === true,
    };
  };
  const groupWordName = (code: string) => {
    const group = state.groups.find((g) => g.groupCode === code);
    return group === undefined ? code : nameOf(group.groupCode, group.names);
  };
  const dragWords: DragWords = {
    instructions: t('drag.instructions'),
    pickedRow: (code) => t('drag.picked', { name: placeWords(code, '', 0).attribute }),
    pickedGroup: (code) => t('drag.picked', { name: groupWordName(code) }),
    overRow: (code, group, index) => {
      const w = placeWords(code, group, index);
      return t(w.same ? 'drag.over-place' : 'drag.over-group', {
        attribute: w.attribute,
        group: w.group,
        place: w.place,
        total: w.total,
      });
    },
    overGroup: (code, index) =>
      t('drag.over-place', {
        attribute: groupWordName(code),
        place: index + 1,
        total: state.groups.length,
      }),
    droppedRow: (code, group, index) => {
      const w = placeWords(code, group, index);
      return t(w.same ? 'moved' : 'moved-group', {
        attribute: w.attribute,
        group: w.group,
        place: w.place,
        total: w.total,
      });
    },
    droppedGroup: (code, index) =>
      t('moved', { attribute: groupWordName(code), place: index + 1, total: state.groups.length }),
    cancelled: (name) =>
      t('drag.cancelled', { name: groupWordName(name) === name ? name : groupWordName(name) }),
  };

  function dropRow(code: string, to: { readonly group: string; readonly index: number }) {
    const from = state.groups.findIndex((g) => g.entries.some((entry) => entry.code === code));
    const target = state.groups.findIndex((g) => g.groupCode === to.group);
    const fromIndex = state.groups[from]?.entries.findIndex((entry) => entry.code === code) ?? -1;
    if (from < 0 || target < 0 || fromIndex < 0) return;
    const next = moveEntryTo(state, from, fromIndex, target, to.index);
    if (next === state) return;
    setState(next);
    focusNext.current = `[data-row="${code}"] [data-drag]`;
    setAnnouncement(
      from === target
        ? t('moved', {
            attribute: placeWords(code, to.group, to.index).attribute,
            place: to.index + 1,
            total: next.groups[target]?.entries.length ?? 0,
          })
        : t('moved-group', {
            attribute: placeWords(code, to.group, to.index).attribute,
            group: groupName(target),
          }),
    );
  }

  function dropGroup(code: string, index: number) {
    const from = state.groups.findIndex((g) => g.groupCode === code);
    const next = moveGroupTo(state, from, index);
    if (next === state) return;
    setState(next);
  }

  function actionsFor(g: number, e: number): readonly RowAction[] {
    const group = state.groups[g];
    const entry = group?.entries[e];
    if (group === undefined || entry === undefined) return [];
    const first = e === 0;
    const last = e === group.entries.length - 1;
    const attributeId = entry.attributeId ?? null;
    const open: RowAction[] =
      attributeId === null
        ? []
        : [
            {
              id: 'open',
              label: t('open-attribute'),
              onSelect: () => window.location.assign(attributePath(attributeId)),
            },
          ];
    // The core group's members are fixed by the API: they stay where they are.
    if (isCore(group)) return open;
    const others: RowAction[] = state.groups.flatMap((other, index) =>
      index === g || isCore(other)
        ? []
        : [
            {
              id: `group-${other.groupCode}`,
              label: t('move-to-group', { group: nameOf(other.groupCode, other.names) }),
              onSelect: () => toGroup(g, e, index),
            },
          ],
    );
    return [
      {
        id: 'top',
        label: t('move-top'),
        disabled: first,
        ...(first ? { reason: t('already-first') } : {}),
        onSelect: () => edge(g, e, 'top'),
      },
      {
        id: 'bottom',
        label: t('move-bottom'),
        disabled: last,
        ...(last ? { reason: t('already-last') } : {}),
        onSelect: () => edge(g, e, 'bottom'),
      },
      ...others,
      ...open,
      {
        id: 'remove',
        label: t('remove-from-set'),
        tone: 'critical' as const,
        onSelect: () => {
          const entry = state.groups[g]?.entries[e];
          if (entry !== undefined)
            removal.ask({
              what: { name: nameOf(entry.code, entry.names) },
              effect: 'save',
              onConfirm: () => remove(g, e),
            });
        },
      },
    ];
  }

  function groupMenu(g: number): readonly MenuItem[] {
    return [
      {
        id: 'remove',
        label: t('group-remove-label'),
        tone: 'critical',
        onSelect: () => {
          const group = state.groups[g];
          if (group !== undefined)
            removal.ask({
              what: { name: nameOf(group.groupCode, group.names) },
              effect: 'save',
              onConfirm: () => setState(removeGroup(state, g)),
            });
        },
      },
    ];
  }

  const options = candidates.map((item) => {
    const inCore = coreCodes.has(item.code);
    const inSet = held.has(item.code);
    return {
      value: item.code,
      label: nameOf(item.code, item.names),
      description: item.code,
      disabled: inSet,
      ...(inSet
        ? { description: partsText([item.code, inCore ? t('in-core') : t('in-set')], pageLocale) }
        : {}),
    };
  });

  function addPicked(g: number, picked: readonly { readonly value: string }[]) {
    let next = state;
    for (const pick of picked) {
      const item = candidates.find((candidate) => candidate.code === pick.value);
      if (item === undefined) continue;
      next = addEntry(next, g, {
        code: item.code,
        attributeId: item.id,
        level: 'optional',
        names: item.names,
        dataType: item.dataType,
        isVariantOption: item.isVariantOption,
        material: item.material,
      });
    }
    setState(next);
  }

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-4">
      {removal.dialog}
      <div className="flex items-start gap-2">
        <a
          href={FEATURE_SETS_PATH}
          onClick={backToList}
          aria-label={t('back')}
          title={t('back')}
          className="inline-flex size-(--mp-size-control) shrink-0 items-center justify-center rounded-md text-icon hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="arrow-left" />
        </a>
        <PageHeader
          className="min-w-0 flex-1"
          actionsSlot={false}
          title={pageTitle}
          badges={
            <>
              <Badge tone={detail.status === 'active' ? 'success' : 'neutral'}>
                {ta(`feature-sets.status.${detail.status}`)}
              </Badge>
              <Badge tone="neutral">
                {ta('feature-sets.products', { count: detail.productCount })}
              </Badge>
            </>
          }
          actions={
            <Button variant="secondary" onClick={() => setPreviewing(true)}>
              {t('preview.open')}
            </Button>
          }
        />
      </div>
      <form
        className="flex min-w-0 flex-col gap-4"
        noValidate
        aria-label={t('label')}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {failure !== null ? <Banner tone="critical">{t(`error.${failure}`)}</Banner> : null}
        {listFailed ? <Banner tone="critical">{t('error.attributes-unavailable')}</Banner> : null}
        {tight.length > 0 ? (
          <Banner tone="info" title={t('impact.title')}>
            {t('impact.body', {
              count: detail.productCount,
              attributes: listText(tight, pageLocale),
            })}
          </Banner>
        ) : null}
        {material.length > 0 ? (
          <Banner tone="attention" title={t('material.title')}>
            {t('material.body', { attributes: listText(material, pageLocale) })}
          </Banner>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label={t('language')}
            value={locale}
            onChange={(event) => setLocale(event.target.value)}
            options={locales.supported.map((tag) => ({
              value: tag,
              label: languageName(tag, locales.supported, pageLocale),
            }))}
          />
          <div className="flex flex-col gap-1">
            <TextField
              name="feature-set-name"
              label={t('name', { language })}
              lang={locale}
              dir={directionOf(locale)}
              value={state.names[locale] ?? ''}
              onChange={(event) =>
                setState({ ...state, names: { ...state.names, [locale]: event.target.value } })
              }
            />
            {missingNames.length > 0 ? (
              <span>
                <Badge tone="attention">
                  {t('missing', {
                    languages: listText(
                      missingNames.map((tag) => languageName(tag, locales.supported, pageLocale)),
                      pageLocale,
                    ),
                  })}
                </Badge>
              </span>
            ) : null}
          </div>
        </div>
        {state.groups.length === 0 ? (
          <EmptyState size="compact" icon="columns" title={t('no-groups')} />
        ) : null}
        <DragFrame
          groups={state.groups.map((group) => ({
            code: group.groupCode,
            rows: group.entries.map((entry) => entry.code),
          }))}
          words={dragWords}
          onMoveRow={dropRow}
          onMoveGroup={dropGroup}
        >
          {state.groups.map((group, g) => {
            const core = isCore(group);
            const open = !collapsed.has(group.groupCode);
            const display = nameOf(group.groupCode, group.names);
            return (
              <GroupSection
                key={group.groupCode}
                code={group.groupCode}
                core={core}
                label={ta('feature-sets.group', { group: group.groupCode })}
                grip={t('drag-group', { group: display })}
              >
                {(handle) => (
                  <>
                    <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                      {handle}
                      <IconButton
                        icon={open ? 'chevron-down' : 'chevron-right'}
                        label={t(open ? 'group-collapse' : 'group-expand', { group: display })}
                        aria-expanded={open}
                        onClick={() => {
                          const next = new Set(collapsed);
                          if (open) next.add(group.groupCode);
                          else next.delete(group.groupCode);
                          setCollapsed(next);
                        }}
                      />
                      {core ? (
                        <span className="shrink-0 text-icon" title={t('core')}>
                          <Icon name="lock" />
                        </span>
                      ) : null}
                      <label className="flex min-w-40 flex-1 items-center gap-2">
                        <input
                          name={`group-${group.groupCode}`}
                          aria-label={t('group-name', { group: group.groupCode, language })}
                          lang={locale}
                          dir={directionOf(locale)}
                          value={group.names[locale] ?? ''}
                          placeholder={display}
                          onChange={(event) =>
                            setState(
                              renameGroup(state, g, {
                                ...group.names,
                                [locale]: event.target.value,
                              }),
                            )
                          }
                          className="min-h-(--mp-size-control-sm) min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-2 text-base font-semibold text-fg hover:border-line focus-visible:border-line focus-visible:outline-2 focus-visible:outline-focus"
                        />
                        <span className="shrink-0 text-icon-muted">
                          <Icon name="pencil" />
                        </span>
                      </label>
                      {core ? <Badge tone="neutral">{t('core')}</Badge> : null}
                      <span className="ms-auto flex items-center gap-2 max-sm:w-full max-sm:justify-between">
                        <span className="text-sm whitespace-nowrap text-fg-muted">
                          {t('group-count', { count: group.entries.length })}
                        </span>
                        {core ? null : (
                          <span className="flex items-center gap-1">
                            <IconButton
                              icon="chevron-up"
                              label={t('group-up', { group: group.groupCode })}
                              aria-disabled={g <= 1 || undefined}
                              className={g <= 1 ? 'opacity-40' : ''}
                              {...(g <= 1 ? { title: t('already-first') } : {})}
                              onClick={() => {
                                if (g > 1) setState(moveGroup(state, g, -1));
                              }}
                            />
                            <IconButton
                              icon="chevron-down"
                              label={t('group-down', { group: group.groupCode })}
                              aria-disabled={g === state.groups.length - 1 || undefined}
                              className={g === state.groups.length - 1 ? 'opacity-40' : ''}
                              {...(g === state.groups.length - 1
                                ? { title: t('already-last') }
                                : {})}
                              onClick={() => {
                                if (g < state.groups.length - 1) setState(moveGroup(state, g, 1));
                              }}
                            />
                            <Menu
                              label={t('group-actions', { group: group.groupCode })}
                              items={groupMenu(g)}
                            />
                          </span>
                        )}
                      </span>
                    </div>
                    {open ? (
                      <>
                        {group.entries.length > 0 ? (
                          <>
                            <div
                              aria-hidden="true"
                              className={`hidden ${COLUMNS} gap-3 border-b border-line px-3 py-1 text-sm text-fg-muted lg:grid`}
                            >
                              <span>{t('col-attribute')}</span>
                              <span className="hidden xl:block">{t('col-type')}</span>
                              <span>{t('col-requirement')}</span>
                              <span />
                            </div>
                            <RowList
                              group={group.groupCode}
                              codes={group.entries.map((entry) => entry.code)}
                              disabled={core}
                            >
                              <ul className="divide-y divide-line">
                                {group.entries.map((entry, e) => {
                                  const props = {
                                    entry,
                                    name: nameOf(entry.code, entry.names),
                                    first: e === 0,
                                    last: e === group.entries.length - 1,
                                    core,
                                    levelLocked: isLevelLocked(group, entry),
                                    actions: actionsFor(g, e),
                                    onLevel: (level: RequirementLevel) =>
                                      setState(setLevel(state, g, e, level)),
                                    onUp: () => step(g, e, -1),
                                    onDown: () => step(g, e, 1),
                                  };
                                  return core ? (
                                    <FeatureSetRow key={entry.code} {...props} />
                                  ) : (
                                    <SortableRow
                                      key={entry.code}
                                      group={group.groupCode}
                                      {...props}
                                    />
                                  );
                                })}
                              </ul>
                            </RowList>
                          </>
                        ) : (
                          <RowList group={group.groupCode} codes={[]} disabled={core}>
                            <p className="px-3 py-3 text-sm text-fg-muted">{t('group-empty')}</p>
                          </RowList>
                        )}
                        {core ? null : (
                          <div data-add={group.groupCode} className="border-t border-line p-3">
                            <div className="sm:max-w-md">
                              <SearchSelect
                                multiple
                                alwaysSearch
                                label={t('add-attribute-to', { group: group.groupCode })}
                                placeholder={t('add-placeholder')}
                                options={options}
                                value={[]}
                                loading={loadingList}
                                onChange={(picked) => addPicked(g, picked)}
                                labels={{
                                  noResults: t('no-match'),
                                  search: t('search-attributes'),
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </>
                    ) : null}
                  </>
                )}
              </GroupSection>
            );
          })}
        </DragFrame>
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            name="new-group"
            label={t('new-group', {
              language: languageName(locales.default, locales.supported, pageLocale),
            })}
            value={newGroup}
            onChange={(event) => setNewGroup(event.target.value)}
            onKeyDown={(event) => {
              // Enter here adds the group, as the button beside it does; it never saves the set.
              if (event.key !== 'Enter') return;
              event.preventDefault();
              addNewGroup();
            }}
          />
          <Button variant="secondary" disabled={newGroup.trim() === ''} onClick={addNewGroup}>
            {t('add-group')}
          </Button>
        </div>
        <SaveBar
          count={dirty ? 1 : 0}
          summary={tr('settings.bar.unsaved')}
          // A removed attribute that products already use blocks the save (the banner above says why).
          errorCount={material.length}
          errorsSummary={tr('settings.bar.errors', { count: material.length })}
          saving={pending}
          labels={{
            region: tr('settings.bar.region'),
            discard: tr('settings.bar.discard'),
            save: tr('settings.bar.save'),
            saving: tr('settings.bar.saving'),
          }}
          onDiscard={discard}
        />
      </form>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {guard.dialog}
      <SellerFormPreview
        open={previewing}
        onClose={() => setPreviewing(false)}
        featureSetId={detail.id}
        featureSetCode={detail.code}
        state={state}
      />
    </div>
  );
}
