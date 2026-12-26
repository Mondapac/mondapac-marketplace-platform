'use client';

import { ActionMenu, Banner, Button, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { partsText } from '../../shared/intl.ts';
import { BlockedWordsWarning } from '../blocked-words-warning.tsx';
import { ConvertToShowcaseDialog } from './convert-dialog.tsx';
import { convertModule } from './convert-shelf.ts';
import { ConvertToSliderDialog } from './convert-slider-dialog.tsx';
import { isTilesRow } from './convert-tiles.ts';
import { ModulePanel } from './module-panel.tsx';
import { ModuleRow } from './module-row.tsx';
import { isEditableModule, moved } from './module-schema.ts';
import { PriceWarning } from './price-warning.tsx';
import { SellerTermsWarning } from './seller-terms-warning.tsx';
import { PageEditorHeader } from './page-editor-header.tsx';
import { ScheduleBanner } from './schedule-banner.tsx';
import { locate, type Target } from './layout-ops.ts';
import type { Layout } from './layout-types.ts';
import { SectionEditor, type SectionActions } from './section-editor.tsx';
import { SectionPanel, sectionsInOrder } from './section-panel.tsx';
import { ModuleStatsContext, useModuleStatsLoader } from './module-stats.ts';
import { useShowcaseInfo, type ShowcaseRowInfo } from './showcase-info.ts';
import { isShownOnSite, sliderIdOf, useSliderInfo, type SliderRowInfo } from './slider-info.ts';
import { SliderPickerDialog } from './slider-picker.tsx';
import { ShowcasePickerDialog } from './showcase-picker.tsx';
import {
  detailRef,
  draftLayoutPath,
  isDrawnOn,
  isReadOnlyPage,
  modulePath,
  slotModulesPath,
  slotOrderPath,
  type PageDetail,
  type PageStarts,
  type Placement,
  type SlotDefinition,
} from './page-types.ts';
import { STALE_CODES, usePageCommand, useProblemText } from './use-page-command.ts';
import type { ShowcaseAccess } from './publish-dialog.tsx';

type Editing = {
  readonly slot: string;
  readonly module: string;
  /** The module being changed; null: a module being added. */
  readonly placement: Placement | null;
  /** In a section: the column a new module goes to. */
  readonly target?: Target;
};

/** One step of this session that Undo can take back (the last 20). */
type HistoryEntry =
  | { readonly kind: 'layout'; readonly label: string; readonly previous: Layout }
  | {
      readonly kind: 'remove';
      readonly label: string;
      readonly oldId: string;
      readonly slot: string;
      readonly module: string;
      readonly config: Readonly<Record<string, unknown>>;
      readonly target: Target;
    };
const HISTORY_MAX = 20;

const replaceId = (layout: Layout, from: string, to: string): Layout =>
  Object.fromEntries(
    Object.entries(layout).map(([slot, sections]) => [
      slot,
      sections.map((section) => ({
        ...section,
        columns: section.columns.map((column) => ({
          modules: column.modules.map((id) => (id === from ? to : id)),
        })),
      })),
    ]),
  );

/**
 * The Content tab of the page editor: the slots of the page's template in order, and in each the
 * modules the draft holds. Without the edit key (or on an archived or locked page) it only shows
 * them. Every change is written to the draft at once; buyers see nothing until it is published.
 */
export function PageContent({
  page: initial,
  canEdit,
  canPublish = false,
  canArchive = false,
  canConvert = false,
  canConvertToSlider = false,
  canReadShowcases = false,
  showcases,
  starts,
  canReadSlides = false,
  canUpload = false,
  canReadStats = false,
  csrfToken,
  zone,
}: {
  readonly page: PageDetail;
  readonly canEdit: boolean;
  readonly canPublish?: boolean;
  readonly canArchive?: boolean;
  /** The reader may edit showcases: a product shelf can be converted to one. */
  readonly canConvert?: boolean;
  /** The reader may add sliders: a Tiles row can be converted to one (slider PR 2.3). */
  readonly canConvertToSlider?: boolean;
  /** The reader may read the showcase library: Showcase is offered in Add module, rows show state. */
  readonly canReadShowcases?: boolean;
  /** What the More menu offers (page editor PR 3.1). */
  readonly starts?: PageStarts;
  /** The showcase keys the Publish dialog uses (list the page's showcases, tick them). */
  readonly showcases?: ShowcaseAccess;
  /**
   * The reader may read the slide library: Slider is offered in Add module and its rows show their
   * state; the home page's slider row counts its live slides.
   */
  readonly canReadSlides?: boolean;
  /** The reader may upload pictures to the slide library, which module pictures use. */
  readonly canUpload?: boolean;
  /** The reader may read how often each module was shown and clicked (key storefront.page.stats). */
  readonly canReadStats?: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.pages.editor');
  const locale = useLocale();
  const names = useTranslations('content.pages.editor.module');
  const slotNames = useTranslations('content.pages.editor.slot');
  const router = useRouter();
  const problemText = useProblemText();
  const command = usePageCommand(csrfToken);
  const [page, setPage] = useState(initial);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<{ slot: string; placement: Placement } | null>(null);
  const [converting, setConverting] = useState<{ slot: string; placement: Placement } | null>(null);
  /**
   * Whether a module of this slot can be converted: a product shelf or the category strip into a
   * showcase, a Tiles row into a slider. The new module must be allowed in the same slot.
   */
  const convertible = (slot: SlotDefinition, placement: Placement): boolean =>
    (canConvert &&
      slot.modules.includes('showcase') &&
      convertModule(placement.module, placement.config) !== null) ||
    (canConvertToSlider && slot.modules.includes('slider') && isTilesRow(placement));
  const [picking, setPicking] = useState<string | null>(null);
  const [pickingSlider, setPickingSlider] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const closedId = useRef<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [history, setHistory] = useState<readonly HistoryEntry[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [refusal, setRefusal] = useState<{ key: string; values?: Record<string, string> } | null>(
    null,
  );
  const layoutT = useTranslations('content.pages.editor');
  const showcaseInfo = useShowcaseInfo(page, canReadShowcases);
  const sliderInfo = useSliderInfo(page, canReadSlides);
  const moduleStats = useModuleStatsLoader(page, canReadStats);
  const focusAfter = useRef<string | null>(null);

  const readOnly = isReadOnlyPage(page, canEdit);
  const ref = detailRef(page);
  // The same slot key can mean different places: Offers' `main` sits under the list.
  const slotLabelOf = (key: string): string =>
    page.templateKey === 'system.offers' && key === 'main'
      ? layoutT('slot-below-list')
      : slotNames.has(key)
        ? slotNames(key)
        : key;
  const moduleName = (key: string): string => (names.has(key) ? names(key) : key);

  // After a move the row's button is a new element; focus goes back to it (or to the other arrow
  // when the row reached the end of the slot), so the next press can follow at once.
  useEffect(() => {
    const wanted = focusAfter.current;
    if (wanted === null) return;
    focusAfter.current = null;
    const [id, by] = wanted.split(':');
    const first = document.querySelector<HTMLButtonElement>(`[data-move="${id}:${by}"]`);
    const other = document.querySelector<HTMLButtonElement>(
      `[data-move="${id}:${by === '1' ? '-1' : '1'}"]`,
    );
    (first !== null && !first.disabled ? first : other)?.focus();
  }, [page]);

  const layout = page.draft.layout ?? null;
  const rules = page.layoutRules ?? null;
  const sectioned = layout !== null && rules !== null;
  const layoutRevision = page.draft.layoutRevision ?? 1;
  const placementMap = useMemo(() => {
    const map = new Map<string, { slot: string; placement: Placement }>();
    for (const [slot, list] of Object.entries(page.draft.placements)) {
      for (const placement of list) map.set(placement.id, { slot, placement });
    }
    return map;
  }, [page.draft.placements]);

  // The first press of a move key lands on the grip of the moved module in its new place.
  useEffect(() => {
    const wanted = focusAfter.current;
    if (wanted === null || !wanted.startsWith('placement:')) return;
    focusAfter.current = null;
    document
      .querySelector<HTMLElement>(`[data-placement="${wanted.slice(10)}"] [data-drag]`)
      ?.focus();
  }, [page]);

  // The panel is for one section; it closes when that section is gone (an Undo of adding it).
  const places = layout === null ? [] : sectionsInOrder(layout, page.slots);
  const openAt = places.findIndex((place) => place.section.id === openId);
  useEffect(() => {
    if (openId !== null && openAt === -1) setOpenId(null);
  }, [openId, openAt]);

  // Focus goes back to the Settings button of the section last shown, which is not always the one
  // the panel was opened from. A task later: the dialog gives focus to its opener first.
  useEffect(() => {
    const id = closedId.current;
    if (openId !== null || id === null) return undefined;
    closedId.current = null;
    const timer = setTimeout(
      () => document.querySelector<HTMLElement>(`[data-settings="${id}"]`)?.focus(),
      0,
    );
    return () => clearTimeout(timer);
  }, [openId]);

  function closeSettings() {
    closedId.current = openId;
    setOpenId(null);
    setAnnouncement('');
  }

  async function write(
    method: 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<boolean> {
    const result = await command.run(method, path, body);
    if (result === null) return false;
    if (!result.ok) {
      if (STALE_CODES.has(result.problem.code)) setHistory([]);
      // The page changed under the editor: a confirmation closes and the banner offers the reload.
      // The module panel stays, so that what was typed can still be read.
      if (STALE_CODES.has(result.problem.code)) setRemoving(null);
      return false;
    }
    setPage(result.page);
    setSaved(true);
    return true;
  }

  function move(slot: string, placements: readonly Placement[], index: number, by: -1 | 1) {
    const placement = placements[index];
    if (placement === undefined) return;
    focusAfter.current = `${placement.id}:${by}`;
    const order = moved(
      placements.map((entry) => entry.id),
      index,
      by,
    );
    void write('PUT', slotOrderPath(ref, slot), { placementIds: order });
  }

  async function save(config: Record<string, unknown>) {
    if (editing === null) return;
    setRefusal(null);
    const section =
      editing.target === undefined
        ? undefined
        : layout?.[editing.target.slot]?.[editing.target.section];
    const done =
      editing.placement === null
        ? await write('POST', slotModulesPath(ref, editing.slot), {
            module: editing.module,
            config,
            ...(sectioned
              ? {
                  layoutRevision,
                  ...(editing.target !== undefined && section !== undefined
                    ? {
                        target: {
                          sectionId: section.id,
                          column: editing.target.column,
                          index: editing.target.index,
                        },
                      }
                    : {}),
                }
              : {}),
          })
        : await write('PUT', modulePath(ref, editing.slot, editing.placement.id), {
            config,
            ...(sectioned && editing.placement.revision !== undefined
              ? { revision: editing.placement.revision }
              : {}),
          });
    if (done) setEditing(null);
  }

  async function remove() {
    if (removing === null) return;
    setRefusal(null);
    const at = sectioned && layout !== null ? locate(layout, removing.placement.id) : null;
    const done = await write(
      'DELETE',
      `${modulePath(ref, removing.slot, removing.placement.id)}${
        sectioned ? `?layoutRevision=${layoutRevision}` : ''
      }`,
    );
    if (done) {
      if (at !== null) {
        const gone = removing;
        setHistory((list) =>
          [
            ...list,
            {
              kind: 'remove' as const,
              label: layoutT('layout.undo.remove', { name: moduleName(gone.placement.module) }),
              oldId: gone.placement.id,
              slot: gone.slot,
              module: gone.placement.module,
              config: gone.placement.config,
              target: at,
            },
          ].slice(-HISTORY_MAX),
        );
      }
      setRemoving(null);
    }
  }

  async function applyLayout(next: Layout, label: string, focusId?: string) {
    if (layout === null || command.pending) return;
    setRefusal(null);
    if (focusId !== undefined) focusAfter.current = `placement:${focusId}`;
    const done = await write('PUT', draftLayoutPath(ref), { layoutRevision, layout: next });
    if (done) {
      setHistory((list) =>
        [...list, { kind: 'layout' as const, label, previous: layout }].slice(-HISTORY_MAX),
      );
      if (focusId === undefined) focusAfter.current = null;
    } else focusAfter.current = null;
  }

  async function undo() {
    const last = history.at(-1);
    if (last === undefined || layout === null) return;
    setRefusal(null);
    if (last.kind === 'layout') {
      const done = await write('PUT', draftLayoutPath(ref), {
        layoutRevision,
        layout: last.previous,
      });
      if (done) {
        setHistory((list) => list.slice(0, -1));
        setAnnouncement(layoutT('layout.undone', { label: last.label }));
      }
      return;
    }
    const section = layout[last.target.slot]?.[last.target.section];
    const before = new Set(placementMap.keys());
    const result = await command.run('POST', slotModulesPath(ref, last.slot), {
      module: last.module,
      config: last.config,
      layoutRevision,
      ...(section === undefined
        ? {}
        : {
            target: {
              sectionId: section.id,
              column: last.target.column,
              index: last.target.index,
            },
          }),
    });
    if (result === null || !result.ok) return;
    const fresh = Object.values(result.page.draft.placements)
      .flat()
      .find((entry) => !before.has(entry.id));
    setPage(result.page);
    // Earlier steps name the old id of this module; it has a new one now.
    setHistory((list) =>
      list
        .slice(0, -1)
        .map((entry) =>
          entry.kind === 'layout' && fresh !== undefined
            ? { ...entry, previous: replaceId(entry.previous, last.oldId, fresh.id) }
            : entry,
        ),
    );
    setAnnouncement(layoutT('layout.undone', { label: last.label }));
  }

  // Where the module in the panel is: its part of the page and, with sections, its section.
  function placeOf(edit: Editing): string {
    const at =
      edit.placement !== null && layout !== null ? locate(layout, edit.placement.id) : edit.target;
    const section = at === null || at === undefined ? undefined : layout?.[at.slot]?.[at.section];
    const label = slotLabelOf(edit.slot);
    if (at === null || at === undefined || section === undefined) return label;
    return partsText(
      [label, section.title ?? t('layout.section-n', { number: at.section + 1 })],
      locale,
    );
  }

  // What Add module offers. The library's modules need its read key. The old product shelf is no
  // longer offered: a showcase does the same and more. Shelves already on a page keep working and
  // can be converted.
  const addable = (slot: SlotDefinition): readonly string[] => [
    ...(canReadShowcases && slot.modules.includes('showcase') ? ['showcase'] : []),
    ...(canReadSlides && slot.modules.includes('slider') ? ['slider'] : []),
    ...slot.modules.filter(
      (m) => isEditableModule(m) && m !== 'product-shelf' && isDrawnOn(page.templateKey, m),
    ),
  ];

  const sectionActions: SectionActions | null =
    layout !== null && rules !== null
      ? {
          layout,
          rules,
          slots: page.slots,
          placements: placementMap,
          editable: !readOnly,
          busy: command.pending,
          moduleName,
          slotLabel: slotLabelOf,
          addable,
          showcaseInfo,
          sliderInfo,
          onSite: (id) => isShownOnSite(page, id),
          canConvertPlacement: convertible,
          announce: setAnnouncement,
          openId,
          editingId: editing?.placement?.id ?? null,
          onOpenSettings: (id) => {
            // A refusal from before belongs to the page, not to this panel.
            if (openId === null) command.reset();
            setRefusal(null);
            setAnnouncement('');
            setOpenId(id);
          },
          onLayout: (next, label, focusId) => void applyLayout(next, label, focusId),
          onAddModule: (slot, target, module) => {
            command.reset();
            setRefusal(null);
            if (module === 'showcase') {
              setPicking(slot);
              return;
            }
            if (module === 'slider') {
              setPickingSlider(slot);
              return;
            }
            setEditing({ slot, module, placement: null, target });
          },
          onToggle: (placement) =>
            void write(
              'PUT',
              modulePath(ref, placementMap.get(placement.id)?.slot ?? '', placement.id),
              {
                enabled: !placement.enabled,
                ...(placement.revision === undefined ? {} : { revision: placement.revision }),
              },
            ),
          onEdit: (slot, placement) => {
            command.reset();
            setEditing({ slot, module: placement.module, placement });
          },
          onRemove: (slot, placement) => {
            command.reset();
            setRemoving({ slot, placement });
          },
          onConvert: (slot, placement) => {
            command.reset();
            setConverting({ slot, placement });
          },
          onRefused: (key, values) =>
            setRefusal({ key, ...(values === undefined ? {} : { values }) }),
        }
      : null;

  const stale = command.problem !== null && STALE_CODES.has(command.problem.code);
  // A refusal of a dialog is shown in it; the rest are shown above the slots.
  const problem = command.problem;
  const panelOpen = sectionActions !== null && !readOnly && openAt !== -1;
  const dialogOpen = editing !== null || removing !== null || panelOpen;
  const problemBanner =
    problem === null ? null : (
      <Banner tone="critical">
        <span>{problemText(problem)}</span>
        {stale ? (
          <>
            {' '}
            <Button variant="link" onClick={() => router.refresh()}>
              {t('reload')}
            </Button>
          </>
        ) : null}
      </Banner>
    );
  const undoDescription =
    history.length === 0
      ? t('layout.undo.label')
      : t('layout.undo.button', { label: history.at(-1)?.label ?? '' });

  return (
    <ModuleStatsContext.Provider value={moduleStats}>
      <div className="flex flex-col gap-4">
        <PageEditorHeader
          page={page}
          tab="content"
          zone={zone}
          canEdit={canEdit}
          schedule={<ScheduleBanner page={page} canCancel={canPublish} csrfToken={csrfToken} />}
          actions={{ canPublish, canArchive, csrfToken, showcases, starts }}
          undo={
            sectioned && !readOnly
              ? {
                  description: undoDescription,
                  disabled: command.pending || history.length === 0,
                  onUndo: () => void undo(),
                }
              : undefined
          }
        />
        {dialogOpen ? null : problemBanner}
        <BlockedWordsWarning
          places={page.blockedFields.map((field) =>
            partsText([moduleName(field.module), slotLabelOf(field.slot), field.path], locale),
          )}
        />
        <PriceWarning
          fields={page.priceFields}
          placeOf={(field) =>
            partsText([moduleName(field.module), slotLabelOf(field.slot), field.path], locale)
          }
        />
        <SellerTermsWarning page={page} moduleName={moduleName} />
        <p role="status" className="sr-only" aria-live="polite">
          {announcement !== '' ? announcement : saved ? t('saved') : ''}
        </p>
        {refusal === null ? null : (
          <Banner tone="attention">{layoutT(refusal.key, refusal.values)}</Banner>
        )}
        {sectioned && !readOnly ? (
          <p className="text-sm text-fg-muted">{t('layout.hint')}</p>
        ) : null}
        {page.kind === 'system' ? (
          <p className="rounded-md border border-dashed border-line px-3 py-2 text-sm text-fg-muted">
            {t('locked-row')}
          </p>
        ) : null}
        {sectionActions !== null ? (
          <SectionEditor a={sectionActions} />
        ) : (
          <div className="flex flex-col gap-4">
            {page.slots.map((slot) => (
              <SlotCard
                key={slot.key}
                slot={slot}
                label={slotLabelOf(slot.key)}
                placements={page.draft.placements[slot.key] ?? []}
                moduleName={moduleName}
                editable={!readOnly}
                busy={command.pending}
                editingId={editing?.placement?.id ?? null}
                addable={addable(slot)}
                showcaseInfo={showcaseInfo}
                sliderInfo={sliderInfo}
                onSite={(id) => isShownOnSite(page, id)}
                onAdd={(module) => {
                  command.reset();
                  if (module === 'showcase') {
                    setPicking(slot.key);
                    return;
                  }
                  if (module === 'slider') {
                    setPickingSlider(slot.key);
                    return;
                  }
                  setEditing({ slot: slot.key, module, placement: null });
                }}
                onMove={(index, by) =>
                  move(slot.key, page.draft.placements[slot.key] ?? [], index, by)
                }
                onToggle={(placement) =>
                  void write('PUT', modulePath(ref, slot.key, placement.id), {
                    enabled: !placement.enabled,
                  })
                }
                onEdit={(placement) => {
                  command.reset();
                  setEditing({ slot: slot.key, module: placement.module, placement });
                }}
                onRemove={(placement) => {
                  command.reset();
                  setRemoving({ slot: slot.key, placement });
                }}
                convertible={(placement) => convertible(slot, placement)}
                onConvert={(placement: Placement) => {
                  command.reset();
                  setConverting({ slot: slot.key, placement });
                }}
              />
            ))}
          </div>
        )}
        {panelOpen ? (
          <SectionPanel
            a={sectionActions}
            places={places}
            at={openAt}
            saved={saved}
            announcement={announcement}
            problem={problemBanner}
            undo={{
              description: undoDescription,
              available: history.length > 0,
              onUndo: () => void undo(),
            }}
            onClose={closeSettings}
          />
        ) : null}
        {editing === null ? null : (
          <ModulePanel
            // A new key per module, so each starts from its own settings.
            key={`${editing.slot}:${editing.placement?.id ?? editing.module}`}
            module={editing.module}
            name={moduleName(editing.module)}
            place={placeOf(editing)}
            initial={editing.placement?.config ?? null}
            problem={problem}
            banner={problemBanner}
            stale={stale}
            pending={command.pending}
            upload={canUpload && canEdit ? { csrfToken } : undefined}
            onSave={(config) => void save(config)}
            onClose={() => {
              command.reset();
              setEditing(null);
            }}
          />
        )}
        {picking === null ? null : (
          <ShowcasePickerDialog
            page={page}
            pageRef={ref}
            slot={picking}
            slotLabel={slotLabelOf(picking)}
            canCreate={canConvert}
            csrfToken={csrfToken}
            command={command}
            onPage={(next) => {
              setPage(next);
              setSaved(true);
            }}
            onClose={() => {
              command.reset();
              setPicking(null);
            }}
          />
        )}
        {pickingSlider === null ? null : (
          <SliderPickerDialog
            page={page}
            pageRef={ref}
            slot={pickingSlider}
            slotLabel={slotLabelOf(pickingSlider)}
            command={command}
            onPage={(next) => {
              setPage(next);
              setSaved(true);
            }}
            onClose={() => {
              command.reset();
              setPickingSlider(null);
            }}
          />
        )}
        {converting === null ? null : converting.placement.module === 'tiles' ? (
          <ConvertToSliderDialog
            page={page}
            pageRef={ref}
            slot={converting.slot}
            placement={converting.placement}
            moduleName={moduleName(converting.placement.module)}
            csrfToken={csrfToken}
            command={command}
            onPage={(next) => {
              setPage(next);
              setSaved(true);
            }}
            onClose={() => {
              command.reset();
              setConverting(null);
            }}
          />
        ) : (
          <ConvertToShowcaseDialog
            page={page}
            pageRef={ref}
            slot={converting.slot}
            placement={converting.placement}
            shelfName={moduleName(converting.placement.module)}
            csrfToken={csrfToken}
            command={command}
            onPage={(next) => {
              setPage(next);
              setSaved(true);
            }}
            onClose={() => {
              command.reset();
              setConverting(null);
            }}
          />
        )}
        {removing === null ? null : (
          <Dialog
            open
            title={t('remove-title', { name: moduleName(removing.placement.module) })}
            onClose={() => {
              command.reset();
              setRemoving(null);
            }}
            actions={
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    command.reset();
                    setRemoving(null);
                  }}
                >
                  {t('cancel')}
                </Button>
                <Button
                  variant="destructive-solid"
                  loading={command.pending}
                  onClick={() => void remove()}
                >
                  {t('remove')}
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-3">
              {problem === null ? null : <Banner tone="critical">{problemText(problem)}</Banner>}
              <p>{t('remove-body')}</p>
            </div>
          </Dialog>
        )}
      </div>
    </ModuleStatsContext.Provider>
  );
}

function SlotCard({
  slot,
  label,
  placements,
  moduleName,
  editable,
  busy,
  onAdd,
  onMove,
  onToggle,
  onEdit,
  onRemove,
  onConvert,
  convertible,
  editingId,
  addable,
  showcaseInfo,
  sliderInfo,
  onSite,
}: {
  readonly slot: SlotDefinition;
  readonly label: string;
  readonly placements: readonly Placement[];
  readonly moduleName: (key: string) => string;
  readonly editable: boolean;
  readonly busy: boolean;
  readonly onAdd: (module: string) => void;
  readonly onMove: (index: number, by: -1 | 1) => void;
  readonly onToggle: (placement: Placement) => void;
  readonly onEdit: (placement: Placement) => void;
  readonly onRemove: (placement: Placement) => void;
  readonly onConvert: (placement: Placement) => void;
  /** Whether a module can be converted (into a showcase or a slider). */
  readonly convertible: (placement: Placement) => boolean;
  /** The module open in the panel. */
  readonly editingId: string | null;
  /** The modules Add module offers here. */
  readonly addable: readonly string[];
  readonly showcaseInfo: ReadonlyMap<string, ShowcaseRowInfo>;
  readonly sliderInfo: ReadonlyMap<string, SliderRowInfo>;
  readonly onSite: (placementId: string) => boolean;
}) {
  const t = useTranslations('content.pages.editor');
  const fixed = slot.kind === 'fixed';
  const full = placements.length >= slot.max;
  return (
    <section
      aria-label={label}
      className={`flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-4 ${
        fixed ? 'border-dashed border-line' : 'border-line'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{label}</h2>
          <p className="text-sm text-fg-muted">
            {fixed
              ? t('slot-fixed')
              : slot.min > 0
                ? t('slot-count-min', { count: placements.length, max: slot.max, min: slot.min })
                : t('slot-count', { count: placements.length, max: slot.max })}
          </p>
        </div>
        {editable && !fixed && addable.length > 0 ? (
          <ActionMenu
            label={t('add-module')}
            disabled={full || busy}
            {...(full ? { hint: t('slot-full', { max: slot.max }) } : {})}
            items={addable.map((module) => ({
              id: module,
              label: moduleName(module),
              onSelect: () => onAdd(module),
            }))}
          />
        ) : null}
      </div>
      {fixed ? null : placements.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('slot-empty')}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {placements.map((placement, index) => (
            <ModuleRow
              key={placement.id}
              placement={placement}
              index={index}
              count={placements.length}
              min={slot.min}
              editable={editable}
              busy={busy}
              open={placement.id === editingId}
              onMove={(by) => onMove(index, by)}
              onToggle={() => onToggle(placement)}
              onEdit={() => onEdit(placement)}
              onRemove={() => onRemove(placement)}
              slider={sliderInfo.get(sliderIdOf(placement) ?? '')}
              onSite={onSite(placement.id)}
              {...(placement.module === 'showcase' &&
              typeof placement.config.showcaseId === 'string'
                ? { showcase: showcaseInfo.get(placement.config.showcaseId) }
                : {})}
              {...(convertible(placement) ? { onConvert: () => onConvert(placement) } : {})}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
