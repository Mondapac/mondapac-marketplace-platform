'use client';

import { Button, IconButton, InspectorPanel } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { partsText } from '../../shared/intl.ts';
import { blockingModule, setPreset, updateSection } from './layout-ops.ts';
import type { Layout, Section } from './layout-types.ts';
import type { SectionActions } from './section-editor.tsx';
import { SectionSettings } from './section-settings.tsx';

/** The modules a phone may swipe as one row (the API allows the same two). */
const SWIPE_MODULES: readonly string[] = ['banner', 'tiles'];

export interface SectionPlace {
  readonly slot: string;
  readonly index: number;
  readonly section: Section;
}

/** Every section of the page in page order: the template's slots, and in each its sections. */
export function sectionsInOrder(
  layout: Layout,
  slots: SectionActions['slots'],
): readonly SectionPlace[] {
  return slots.flatMap((slot) =>
    slot.kind === 'fixed'
      ? []
      : (layout[slot.key] ?? []).map((section, index) => ({ slot: slot.key, index, section })),
  );
}

/**
 * The settings of one section in a panel over the page, with previous and next section in its
 * header. The page behind is inert, so what it would say (saved, a refusal, Undo) is said here.
 */
export function SectionPanel({
  a,
  places,
  at,
  saved,
  announcement,
  problem,
  undo,
  onClose,
}: {
  readonly a: SectionActions;
  readonly places: readonly SectionPlace[];
  /** The index of the open section in `places`. */
  readonly at: number;
  /** A change of this visit reached the draft. */
  readonly saved: boolean;
  /** What Undo took back, for a screen reader. */
  readonly announcement: string;
  /** Why the last change was refused, with the reload when the page changed under the editor. */
  readonly problem: ReactNode;
  readonly undo: {
    readonly description: string;
    readonly available: boolean;
    readonly onUndo: () => void;
  };
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.pages.editor.layout');
  const locale = useLocale();
  const place = places[at];
  if (place === undefined) return null;
  const { slot, index, section } = place;
  const nameOf = (entry: SectionPlace) =>
    entry.section.title ?? t('section-n', { number: entry.index + 1 });
  const name = nameOf(place);
  const moduleOf = (id: string) => a.placements.get(id)?.placement.module ?? '';
  const change = (next: Layout) => a.onLayout(next, t('undo.section', { name }));

  const step = (by: -1 | 1) => {
    const next = places[at + by];
    const label = t(by === -1 ? 'panel.previous' : 'panel.next');
    return (
      <IconButton
        icon={by === -1 ? 'chevron-left' : 'chevron-right'}
        className="max-sm:size-11"
        label={
          next === undefined
            ? label
            : t(by === -1 ? 'panel.previous-named' : 'panel.next-named', { name: nameOf(next) })
        }
        disabled={next === undefined}
        onClick={() => {
          if (next === undefined) return;
          a.onOpenSettings(next.section.id);
          document
            .querySelector(`[data-section="${next.section.id}"]`)
            ?.scrollIntoView?.({ block: 'center' });
        }}
      />
    );
  };

  return (
    <InspectorPanel
      title={t('panel.title')}
      subtitle={partsText([a.slotLabel(slot), name], locale)}
      recordKey={section.id}
      closeLabel={t('panel.close')}
      onClose={onClose}
      nav={
        <div className="flex shrink-0 items-center">
          {step(-1)}
          <span className="text-sm whitespace-nowrap text-fg-muted">
            {t('panel.position', { position: at + 1, count: places.length })}
          </span>
          {step(1)}
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p role="status" className="min-w-0 text-sm text-fg-muted max-sm:w-full">
            {a.busy ? t('panel.saving') : saved ? t('panel.saved') : t('panel.autosave')}
          </p>
          <p role="status" className="sr-only">
            {announcement}
          </p>
          <Button
            variant="secondary"
            softDisabled={!undo.available || a.busy}
            title={undo.description}
            aria-describedby="section-panel-undo"
            onClick={undo.onUndo}
          >
            {t('undo.label')}
          </Button>
          <span id="section-panel-undo" className="sr-only">
            {undo.description}
          </span>
          <Button className="sm:hidden" onClick={onClose}>
            {t('panel.done')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {problem}
        <SectionSettings
          // Each section starts from its own title and link.
          key={section.id}
          section={section}
          rules={a.rules}
          busy={a.busy}
          swipeOk={section.columns.every((column) =>
            column.modules.every((id) => SWIPE_MODULES.includes(moduleOf(id))),
          )}
          blocked={(preset) => {
            const stop = blockingModule(a.layout, slot, index, preset, moduleOf);
            return stop === null ? null : a.moduleName(stop);
          }}
          onPreset={(preset) => {
            const next = setPreset(a.layout, slot, index, preset, moduleOf);
            if (next !== null) change(next);
          }}
          onPatch={(patch) => change(updateSection(a.layout, slot, index, patch))}
        />
      </div>
    </InspectorPanel>
  );
}
