'use client';

import { Button, InspectorPanel, useUnsavedChangesGuard } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ModuleForm, type FieldCodes, type PictureUpload } from './module-form.tsx';
import { blankConfig, configOf } from './module-schema.ts';
import type { PageProblem } from './use-page-command.ts';

/** The same text for the same settings, whatever the order of the keys. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );

/**
 * One module's settings in the panel over the page: a new module starts from its blank settings,
 * an existing one from the draft's. Save writes the draft; the API checks every setting and its
 * refusals are shown on the field they name. Leaving with unsaved input, by any way, asks first.
 */
export function ModulePanel({
  module,
  name,
  place,
  initial,
  problem,
  banner,
  stale,
  pending,
  onSave,
  onClose,
  upload,
}: {
  readonly module: string;
  /** The module's name as buyers' editors know it ("Banner"). */
  readonly name: string;
  /** Where the module is: its part of the page and its section. */
  readonly place: string;
  /** The settings of the module being edited; absent: a module being added. */
  readonly initial: Readonly<Record<string, unknown>> | null;
  readonly problem: PageProblem | null;
  /** Why the last save was refused, with the reload when the page changed under the editor. */
  readonly banner: ReactNode;
  /** The page changed under the editor: what was typed stays to be read, but cannot be saved. */
  readonly stale: boolean;
  readonly pending: boolean;
  readonly onSave: (config: Record<string, unknown>) => void;
  readonly onClose: () => void;
  /** The reader may upload pictures to the library (storefront.slide.edit). */
  readonly upload?: PictureUpload | undefined;
}) {
  const t = useTranslations('content.pages.editor');
  const [start] = useState<Record<string, unknown>>(() =>
    initial === null ? blankConfig(module) : structuredClone(initial),
  );
  const [draft, setDraft] = useState(start);
  const errors: FieldCodes = new Map(
    problem?.code === 'validation.failed' ? problem.fields.map((f) => [f.path, f.code]) : [],
  );
  const dirty = stable(configOf(draft)) !== stable(configOf(start));
  const guard = useUnsavedChangesGuard(dirty, {
    title: t('discard.title'),
    message: t('discard.message'),
    stay: t('discard.stay'),
    leave: t('discard.leave'),
    destructive: true,
  });
  const close = () => {
    if (!pending) guard.confirm(onClose);
  };

  // A refusal is read where it is: the banner at the top, then the first field it names.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem === null) return;
    const field = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field === null || field === undefined) {
      body.current?.scrollIntoView?.({ block: 'start' });
      return;
    }
    field.focus({ preventScroll: true });
    field.scrollIntoView?.({ block: 'center' });
  }, [problem]);

  return (
    <>
      <InspectorPanel
        title={initial === null ? t('add-title', { name }) : t('edit-title', { name })}
        subtitle={place}
        recordKey={module}
        closeLabel={t('layout.panel.close')}
        onClose={close}
        footer={
          <div className="flex flex-col gap-2">
            <p role="status" className="text-sm text-fg-muted">
              {dirty ? <span className="font-medium text-fg">{t('unsaved')} </span> : null}
              {t('save-note')}
            </p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              <Button
                loading={pending}
                disabled={stale || (initial !== null && !dirty)}
                onClick={() => onSave(configOf(draft))}
              >
                {t('save-draft')}
              </Button>
            </div>
          </div>
        }
      >
        <div ref={body} className="flex flex-col gap-4">
          {banner}
          <ModuleForm
            module={module}
            draft={draft}
            errors={errors}
            onChange={setDraft}
            upload={upload}
          />
        </div>
      </InspectorPanel>
      {guard.dialog}
    </>
  );
}
