'use client';

import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ActionMenu, Badge, Banner, Button, Dialog, Icon, Menu, Switch } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { partsText } from '../../shared/intl.ts';
import { ModuleRow } from './module-row.tsx';
import {
  addSection,
  destinations,
  locate,
  moveModule,
  moveSection,
  newSection,
  removeSection,
  updateSection,
  type Destination,
  type Target,
} from './layout-ops.ts';
import {
  PRESET_SHARES,
  PRESETS,
  fitsColumn,
  narrowReasonOf,
  type Layout,
  type LayoutRules,
  type Preset,
  type Section,
} from './layout-types.ts';
import { LayoutGlyph } from './layout-glyph.tsx';
import type { Placement, SlotDefinition } from './page-types.ts';
import type { ShowcaseRowInfo } from './showcase-info.ts';
import { sliderIdOf, type SliderRowInfo } from './slider-info.ts';

const modId = (id: string) => `mod:${id}`;
const colId = (slot: string, s: number, c: number) => `col:${slot}:${s}:${c}`;
const kindOf = (data: unknown): string => {
  const type = (data as { type?: unknown } | undefined)?.type;
  return typeof type === 'string' ? type : '';
};

/** A module goes to the module or empty column under the pointer. */
const collisions: CollisionDetection = (args) => {
  const containers = args.droppableContainers.filter((c) =>
    ['mod', 'col'].includes(kindOf(c.data.current)),
  );
  const scoped = { ...args, droppableContainers: containers };
  const within = pointerWithin(scoped);
  const mods = within.filter((hit) => String(hit.id).startsWith('mod:'));
  if (mods.length > 0) return mods;
  return within.length > 0 ? within : closestCenter(scoped);
};

/** What the section editor needs from the page editor: the data and every action. */
export interface SectionActions {
  readonly layout: Layout;
  readonly rules: LayoutRules;
  readonly slots: readonly SlotDefinition[];
  readonly placements: ReadonlyMap<
    string,
    { readonly slot: string; readonly placement: Placement }
  >;
  readonly editable: boolean;
  readonly busy: boolean;
  readonly moduleName: (key: string) => string;
  readonly slotLabel: (key: string) => string;
  readonly addable: (slot: SlotDefinition) => readonly string[];
  readonly showcaseInfo: ReadonlyMap<string, ShowcaseRowInfo>;
  readonly sliderInfo: ReadonlyMap<string, SliderRowInfo>;
  /** Whether buyers have the module on the page now. */
  readonly onSite: (placementId: string) => boolean;
  /** Whether a module of the slot can be converted (into a showcase or a slider). */
  readonly canConvertPlacement: (slot: SlotDefinition, placement: Placement) => boolean;
  readonly announce: (text: string) => void;
  /** The section whose settings panel is open (one at a time), and how to open one. */
  readonly openId: string | null;
  /** The module whose form is open in the panel. */
  readonly editingId: string | null;
  readonly onOpenSettings: (sectionId: string) => void;
  readonly onLayout: (next: Layout, label: string, focusId?: string) => void;
  readonly onAddModule: (slot: string, target: Target, module: string) => void;
  readonly onToggle: (placement: Placement) => void;
  readonly onEdit: (slot: string, placement: Placement) => void;
  readonly onRemove: (slot: string, placement: Placement) => void;
  readonly onConvert: (slot: string, placement: Placement) => void;
  readonly onRefused: (key: string, values?: Record<string, string>) => void;
}

/** Whether the slot may take the module (its template allows it and it is not full). */
function slotAccepts(
  a: SectionActions,
  module: string,
  slot: string,
  movingFrom?: string,
): boolean {
  const def = a.slots.find((entry) => entry.key === slot);
  if (def === undefined || def.kind === 'fixed' || !def.modules.includes(module)) return false;
  if (movingFrom === slot) return true;
  const count = (a.layout[slot] ?? []).reduce(
    (sum, section) => sum + section.columns.reduce((n, c) => n + c.modules.length, 0),
    0,
  );
  return count < def.max;
}

function moduleOfId(a: SectionActions, id: string): string {
  return a.placements.get(id)?.placement.module ?? '';
}

/** Every module-moving action goes through here: the same rules for drag, menu and dialog. */
export function applyMove(a: SectionActions, id: string, target: Target, text: string): void {
  const from = locate(a.layout, id);
  const module = moduleOfId(a, id);
  const to = a.layout[target.slot]?.[target.section];
  if (from === null || to === undefined) return;
  if (!fitsColumn(module, to.preset, target.column)) {
    a.onRefused(`layout.too-narrow.${narrowReasonOf(module)}`);
    return;
  }
  const sameColumn =
    from.slot === target.slot && from.section === target.section && from.column === target.column;
  if (
    !sameColumn &&
    (to.columns[target.column]?.modules.length ?? 0) >= a.rules.maxModulesPerColumn
  ) {
    a.onRefused('layout.column-full', { max: String(a.rules.maxModulesPerColumn) });
    return;
  }
  const next = moveModule(
    a.layout,
    id,
    target,
    (m, slot) => slotAccepts(a, m, slot, from.slot),
    (value) => moduleOfId(a, value),
  );
  if (next === null) {
    a.onRefused('layout.not-allowed-here', { name: a.moduleName(module) });
    return;
  }
  a.onLayout(next, text, id);
}

/** All sections of all slots under one drag context; fixed slots show their locked block. */
export function SectionEditor({ a }: { readonly a: SectionActions }) {
  const t = useTranslations('content.pages.editor.layout');
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [movingTo, setMovingTo] = useState<string | null>(null);

  const nameOf = (id: string): string => a.moduleName(moduleOfId(a, id));
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('drag-start', { name: nameOf(String(active.id).slice(4)) }),
    onDragOver: () => undefined,
    onDragEnd: () => undefined,
    onDragCancel: ({ active }) => t('drag-cancel', { name: nameOf(String(active.id).slice(4)) }),
  };

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (over === null || !String(active.id).startsWith('mod:')) return;
    const id = String(active.id).slice(4);
    const data = over.data.current as
      { type?: string; slot?: string; section?: number; column?: number } | undefined;
    let target: Target | null = null;
    if (data?.type === 'col' && data.slot !== undefined) {
      const modules =
        a.layout[data.slot]?.[data.section ?? 0]?.columns[data.column ?? 0]?.modules ?? [];
      target = {
        slot: data.slot,
        section: data.section ?? 0,
        column: data.column ?? 0,
        index: modules.filter((value) => value !== id).length,
      };
    } else if (data?.type === 'mod') {
      const at = locate(a.layout, String(over.id).slice(4));
      if (at !== null) target = at;
    }
    if (target === null) return;
    const from = locate(a.layout, id);
    if (
      from !== null &&
      from.slot === target.slot &&
      from.section === target.section &&
      from.column === target.column &&
      from.index === target.index
    ) {
      return;
    }
    applyMove(a, id, target, t('undo.move', { name: nameOf(id) }));
  }

  return (
    <DndContext
      id="page-sections-dnd"
      sensors={sensors}
      collisionDetection={collisions}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t('drag-instructions') },
      }}
      onDragEnd={onDragEnd}
    >
      <div className="flex flex-col gap-4">
        {a.slots.map((slot) =>
          slot.kind === 'fixed' ? (
            <section
              key={slot.key}
              aria-label={a.slotLabel(slot.key)}
              className="flex flex-col gap-1 rounded-lg border border-dashed border-line bg-surface p-4"
            >
              <h2 className="text-lg font-semibold">{a.slotLabel(slot.key)}</h2>
              <p className="text-sm text-fg-muted">{t('locked-block')}</p>
            </section>
          ) : (
            <SlotSections key={slot.key} a={a} slot={slot} onMoveTo={setMovingTo} />
          ),
        )}
      </div>
      {movingTo === null ? null : (
        <MoveToDialog a={a} id={movingTo} onClose={() => setMovingTo(null)} />
      )}
    </DndContext>
  );
}

function SlotSections({
  a,
  slot,
  onMoveTo,
}: {
  readonly a: SectionActions;
  readonly slot: SlotDefinition;
  readonly onMoveTo: (id: string) => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const sections = a.layout[slot.key] ?? [];
  const label = a.slotLabel(slot.key);
  const cap = a.rules.maxSectionsBySlot?.[slot.key] ?? a.rules.maxSections;
  const total = Object.values(a.layout).reduce((n, list) => n + list.length, 0);
  const full = sections.length >= cap || total >= a.rules.maxSections;
  const modulesCount = sections.reduce(
    (n, s) => n + s.columns.reduce((m, c) => m + c.modules.length, 0),
    0,
  );
  return (
    <section
      aria-label={label}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{label}</h2>
          <p className="text-sm text-fg-muted">
            {slot.min > 0
              ? t('slot-count-min', { count: modulesCount, max: slot.max, min: slot.min })
              : t('slot-count', { count: modulesCount, max: slot.max })}
          </p>
        </div>
        {a.editable ? (
          <ActionMenu
            label={t('add-section')}
            disabled={full || modulesCount >= slot.max || a.busy}
            {...(full
              ? { hint: t('sections-full', { max: cap }) }
              : modulesCount >= slot.max
                ? { hint: t('slot-full') }
                : {})}
            items={PRESETS.map((preset) => ({
              id: preset,
              label: t(`preset.${preset}`),
              onSelect: () =>
                a.onLayout(addSectionTo(a.layout, slot.key, preset), t('undo.add-section')),
            }))}
          />
        ) : null}
      </div>
      {sections.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('slot-empty')}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {sections.map((section, index) => (
            <SectionCard
              key={section.id}
              a={a}
              slot={slot}
              section={section}
              index={index}
              count={sections.length}
              onMoveTo={onMoveTo}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function addSectionTo(layout: Layout, slot: string, preset: Preset): Layout {
  return addSection(layout, slot, newSection(crypto.randomUUID(), preset));
}

function SectionCard({
  a,
  slot,
  section,
  index,
  count,
  onMoveTo,
}: {
  readonly a: SectionActions;
  readonly slot: SlotDefinition;
  readonly section: Section;
  readonly index: number;
  readonly count: number;
  readonly onMoveTo: (id: string) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.pages.editor.layout');
  const removal = useConfirmRemove();
  const open = a.openId === section.id;
  const name = section.title ?? t('section-n', { number: index + 1 });
  const occupied = section.columns.some((column) => column.modules.length > 0);
  const set = (next: Layout | null, label: string) => {
    if (next !== null) a.onLayout(next, label);
  };
  const addableHere = a.addable(slot);
  const slotModules = (a.layout[slot.key] ?? []).reduce(
    (n, s) => n + s.columns.reduce((m, c) => m + c.modules.length, 0),
    0,
  );
  const pageModules = Object.values(a.layout).reduce(
    (n, list) =>
      n + list.reduce((m, s) => m + s.columns.reduce((k, c) => k + c.modules.length, 0), 0),
    0,
  );
  return (
    <li
      className={`flex min-w-0 flex-col gap-3 rounded-lg border bg-surface-raised p-3 ${
        open ? 'border-accent ring-2 ring-accent' : 'border-line'
      }`}
      data-section={section.id}
      aria-label={name}
    >
      {removal.dialog}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="flex flex-wrap items-center gap-2 font-medium">
            <span className="break-words">{name}</span>
            {section.shown ? null : <Badge tone="neutral">{t('hidden')}</Badge>}
          </h3>
          <p className="flex items-start gap-2 text-sm text-fg-muted">
            <LayoutGlyph preset={section.preset} className="mt-1 h-3 w-6 text-fg-secondary" />
            <span className="min-w-0">
              {partsText(
                [
                  t(`preset.${section.preset}`),
                  t(`width.${section.width}`),
                  section.background === 'none' ? null : t(`background.${section.background}`),
                  section.showOn === 'all' ? null : t(`show-on.${section.showOn}`),
                ].filter((part) => part !== null),
                locale,
              )}
            </span>
          </p>
        </div>
        {a.editable ? (
          <div className="flex flex-wrap items-center gap-1">
            <Switch
              checked={section.shown}
              disabled={a.busy}
              className="relative after:absolute after:-inset-2.5 after:content-['']"
              aria-label={t('shown-switch', { name })}
              onCheckedChange={() =>
                a.onLayout(
                  updateSection(a.layout, slot.key, index, { shown: !section.shown }),
                  t('undo.section', { name }),
                )
              }
            />
            <Button
              variant="secondary"
              aria-haspopup="dialog"
              data-settings={section.id}
              onClick={() => a.onOpenSettings(section.id)}
            >
              {t('settings')}
              <span className="sr-only"> {name}</span>
            </Button>
            <Menu
              label={t('section-more', { name })}
              items={[
                {
                  id: 'up',
                  label: t('move-up'),
                  disabled: a.busy || index === 0,
                  onSelect: () =>
                    set(
                      moveSection(a.layout, slot.key, index, index - 1),
                      t('undo.section', { name }),
                    ),
                },
                {
                  id: 'down',
                  label: t('move-down'),
                  disabled: a.busy || index === count - 1,
                  onSelect: () =>
                    set(
                      moveSection(a.layout, slot.key, index, index + 1),
                      t('undo.section', { name }),
                    ),
                },
                {
                  id: 'remove',
                  label: t('remove-section'),
                  icon: 'trash',
                  tone: 'critical',
                  disabled: a.busy || occupied,
                  ...(occupied ? { reason: t('remove-section-full') } : {}),
                  onSelect: () =>
                    removal.ask({
                      what: { name },
                      effect: 'publish',
                      undo: true,
                      onConfirm: () =>
                        set(
                          removeSection(a.layout, slot.key, index),
                          t('undo.remove-section', { name }),
                        ),
                    }),
                },
              ]}
            />
          </div>
        ) : null}
      </div>
      <div
        className="grid grid-cols-1 gap-3 sm:[grid-template-columns:var(--columns)]"
        style={
          {
            '--columns': PRESET_SHARES[section.preset]
              .map((share) => `minmax(0, ${share}fr)`)
              .join(' '),
          } as React.CSSProperties
        }
        data-columns={section.columns.length}
      >
        {section.columns.map((column, c) => (
          <ColumnBox
            key={c}
            a={a}
            slot={slot}
            section={section}
            sectionIndex={index}
            column={c}
            ids={column.modules}
            addable={addableHere}
            slotFull={slotModules >= slot.max || pageModules >= a.rules.maxModules}
            onMoveTo={onMoveTo}
          />
        ))}
      </div>
    </li>
  );
}

function ColumnBox({
  a,
  slot,
  section,
  sectionIndex,
  column,
  ids,
  addable,
  slotFull,
  onMoveTo,
}: {
  readonly a: SectionActions;
  readonly slot: SlotDefinition;
  readonly section: Section;
  readonly sectionIndex: number;
  readonly column: number;
  readonly ids: readonly string[];
  readonly addable: readonly string[];
  readonly slotFull: boolean;
  readonly onMoveTo: (id: string) => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const drop = useDroppable({
    id: colId(slot.key, sectionIndex, column),
    data: { type: 'col', slot: slot.key, section: sectionIndex, column },
    disabled: !a.editable,
  });
  const colFull = ids.length >= a.rules.maxModulesPerColumn;
  const multi = section.columns.length > 1;
  return (
    <div
      ref={drop.setNodeRef}
      data-column={column}
      className={`flex min-w-0 flex-col gap-2 rounded-md border border-dashed p-2 ${
        drop.isOver ? 'border-focus bg-muted/60' : 'border-line'
      }`}
    >
      {multi ? (
        <p className="text-xs font-medium text-fg-muted">{t('column-n', { number: column + 1 })}</p>
      ) : null}
      <SortableContext
        items={ids.map(modId)}
        strategy={verticalListSortingStrategy}
        disabled={!a.editable}
      >
        {ids.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('column-empty')}</p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {ids.map((id, i) => {
              const entry = a.placements.get(id);
              if (entry === undefined) return null;
              return (
                <SortableModule
                  key={id}
                  a={a}
                  slot={slot}
                  sectionIndex={sectionIndex}
                  column={column}
                  index={i}
                  count={ids.length}
                  placement={entry.placement}
                  onMoveTo={onMoveTo}
                />
              );
            })}
          </ol>
        )}
      </SortableContext>
      {a.editable ? (
        <ActionMenu
          label={t('add-module-here')}
          disabled={a.busy || colFull || slotFull}
          {...(colFull
            ? { hint: t('column-full', { max: a.rules.maxModulesPerColumn }) }
            : slotFull
              ? { hint: t('slot-full') }
              : {})}
          items={addable.map((module) => {
            const fits = fitsColumn(module, section.preset, column);
            return {
              id: module,
              label: a.moduleName(module),
              disabled: !fits,
              ...(fits ? {} : { description: t(`too-narrow.${narrowReasonOf(module)}`) }),
              onSelect: () =>
                a.onAddModule(
                  slot.key,
                  { slot: slot.key, section: sectionIndex, column, index: ids.length },
                  module,
                ),
            };
          })}
        />
      ) : null}
    </div>
  );
}

function SortableModule({
  a,
  slot,
  sectionIndex,
  column,
  index,
  count,
  placement,
  onMoveTo,
}: {
  readonly a: SectionActions;
  readonly slot: SlotDefinition;
  readonly sectionIndex: number;
  readonly column: number;
  readonly index: number;
  readonly count: number;
  readonly placement: Placement;
  readonly onMoveTo: (id: string) => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const sortable = useSortable({
    id: modId(placement.id),
    data: { type: 'mod' },
    disabled: !a.editable,
  });
  const name = a.moduleName(placement.module);
  const showcase =
    placement.module === 'showcase' && typeof placement.config.showcaseId === 'string'
      ? a.showcaseInfo.get(placement.config.showcaseId)
      : undefined;
  const handle: ReactNode = (
    <button
      type="button"
      ref={sortable.setActivatorNodeRef}
      aria-label={t('drag-handle', { name })}
      data-drag=""
      {...sortable.attributes}
      {...sortable.listeners}
      className="inline-flex size-(--mp-size-control-sm) max-sm:size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-icon hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
    >
      <Icon name="grip" />
    </button>
  );
  const step = (by: -1 | 1) => {
    applyMove(
      a,
      placement.id,
      { slot: slot.key, section: sectionIndex, column, index: index + by },
      t('undo.move', { name }),
    );
    a.announce(t('moved-by', { name, position: index + by + 1, count }));
  };
  return (
    <ModuleRow
      placement={placement}
      index={index}
      count={count}
      min={0}
      editable={a.editable}
      busy={a.busy}
      open={a.editingId === placement.id}
      onMove={step}
      onToggle={() => a.onToggle(placement)}
      onEdit={() => a.onEdit(slot.key, placement)}
      onRemove={() => a.onRemove(slot.key, placement)}
      onMoveTo={() => onMoveTo(placement.id)}
      sortable={{
        setNodeRef: sortable.setNodeRef,
        style: {
          transform: CSS.Translate.toString(sortable.transform),
          transition: sortable.transition,
        },
        dragging: sortable.isDragging,
        handle,
      }}
      showcase={showcase}
      slider={a.sliderInfo.get(sliderIdOf(placement) ?? '')}
      onSite={a.onSite(placement.id)}
      {...(a.canConvertPlacement(slot, placement)
        ? { onConvert: () => a.onConvert(slot.key, placement) }
        : {})}
    />
  );
}

/** Every column a module may go to, in page order; the ones it does not fit say why. */
function MoveToDialog({
  a,
  id,
  onClose,
}: {
  readonly a: SectionActions;
  readonly id: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const locale = useLocale();
  const entry = a.placements.get(id);
  if (entry === undefined) return null;
  const module = entry.placement.module;
  const name = a.moduleName(module);
  const from = locate(a.layout, id);
  const list = destinations(
    a.layout,
    module,
    (m, slot) => slotAccepts(a, m, slot, from?.slot),
    a.rules.maxModulesPerColumn,
  );
  const label = (d: Destination): string => {
    const section = a.layout[d.slot]?.[d.section];
    const sectionName = section?.title ?? t('section-n', { number: d.section + 1 });
    const columns = section?.columns.length ?? 1;
    return partsText(
      [
        a.slotLabel(d.slot),
        sectionName,
        ...(columns > 1 ? [t('column-n', { number: d.column + 1 })] : []),
      ],
      locale,
    );
  };
  return (
    <Dialog
      open
      title={t('move-to-title', { name })}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
      }
    >
      <div className="flex flex-col gap-2">
        {list.length === 0 ? <Banner tone="info">{t('no-destination')}</Banner> : null}
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {list.map((d) => {
            const here =
              from !== null &&
              d.slot === from.slot &&
              d.section === from.section &&
              d.column === from.column;
            const closed = !d.fits || (d.full && !here);
            const reason = !d.fits
              ? a.slots.find((s) => s.key === d.slot)?.modules.includes(module) === true
                ? t(`too-narrow.${narrowReasonOf(module)}`)
                : t('not-allowed-here', { name })
              : d.full && !here
                ? t('column-full', { max: a.rules.maxModulesPerColumn })
                : null;
            return (
              <li key={`${d.slot}:${d.section}:${d.column}`}>
                <Button
                  variant="secondary"
                  className="w-full justify-start"
                  disabled={closed || here}
                  onClick={() => {
                    onClose();
                    const count =
                      a.layout[d.slot]?.[d.section]?.columns[d.column]?.modules.filter(
                        (m) => m !== id,
                      ).length ?? 0;
                    applyMove(
                      a,
                      id,
                      { slot: d.slot, section: d.section, column: d.column, index: count },
                      t('undo.move', { name }),
                    );
                    a.announce(t('moved-to', { name, place: label(d) }));
                  }}
                >
                  {label(d)}
                  {here ? ` (${t('current')})` : ''}
                  {reason === null ? null : (
                    <span className="mt-0.5 block text-xs font-normal text-fg-muted">{reason}</span>
                  )}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}
