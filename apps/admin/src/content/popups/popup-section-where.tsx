'use client';

import { Select, SwitchRow, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { EditorCard, type PopupSectionProps } from './popup-fields.tsx';
import { newRow, type FieldCode, type PageRow, type RowErrors } from './popup-form.ts';
import {
  AREAS_SERVED,
  DEVICES,
  MAX_PAGES,
  PAGE_SCOPES,
  SCOPES_WITH_ID,
  UNSERVED_PAGE_SCOPES,
} from './popup-types.ts';

/** "Where and to whom": the devices, the delivery areas and the pages of the buyer site. */
export function PopupWhereSection({
  form,
  errorOf,
  change,
  rowErrors,
  disabled,
  changeRow,
}: PopupSectionProps & {
  readonly rowErrors: RowErrors;
  readonly disabled: boolean;
  readonly changeRow: (key: string, patch: Partial<PageRow>) => void;
}) {
  const t = useTranslations('content.popups.editor');
  return (
    <EditorCard section="where" title={t('section.where')}>
      <Select
        label={t('devices')}
        value={form.devices}
        help={t('devices-help')}
        options={DEVICES.map((device) => ({ value: device, label: t(`device.${device}`) }))}
        onChange={(event) =>
          // The trigger is checked against the devices, so its problem may be gone too.
          change(
            { devices: DEVICES.find((each) => each === event.target.value) ?? 'all' },
            'trigger',
          )
        }
      />
      <p className="text-sm text-fg-muted">{t('audience-note')}</p>
      <TextAreaField
        label={t('areas')}
        optionalLabel={t('optional')}
        rows={2}
        value={form.areas}
        spellCheck={false}
        // The buyer site does not use areas yet (Y5): off with the reason; an old draft
        // that names areas keeps the field open so they can be cleared.
        disabled={!AREAS_SERVED && form.areas.trim() === ''}
        error={errorOf('areas')}
        help={
          AREAS_SERVED
            ? t('areas-help')
            : t(form.areas.trim() === '' ? 'areas-not-served' : 'areas-not-served-clear')
        }
        onChange={(event) => change({ areas: event.target.value }, 'areas')}
      />
      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="mb-1 p-0 text-sm font-medium text-fg">{t('pages')}</legend>
        <p className="text-sm text-fg-muted">{t('pages-help')}</p>
        {errorOf('pages') === undefined ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {errorOf('pages')}
          </p>
        )}
        {form.pages.map((row, index) => (
          <PageRowEditor
            key={row.key}
            row={row}
            index={index}
            count={form.pages.length}
            error={rowErrors[row.key]}
            disabled={disabled}
            onChange={(patch) => changeRow(row.key, patch)}
            onRemove={() =>
              change({ pages: form.pages.filter((each) => each.key !== row.key) }, 'pages')
            }
          />
        ))}
        {!disabled && form.pages.length < MAX_PAGES ? (
          <button
            type="button"
            onClick={() => change({ pages: [...form.pages, newRow('all')] }, 'pages')}
            className="self-start rounded-md border border-line-control bg-surface px-3 py-1.5 text-sm font-medium text-link hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
          >
            {t('add-page')}
          </button>
        ) : null}
      </fieldset>
    </EditorCard>
  );
}

function PageRowEditor({
  row,
  index,
  count,
  error,
  disabled,
  onChange,
  onRemove,
}: {
  readonly row: PageRow;
  readonly index: number;
  readonly count: number;
  readonly error: FieldCode | undefined;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<PageRow>) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.popups.editor');
  const needsId = SCOPES_WITH_ID.includes(row.scope);
  const errorText =
    error === undefined
      ? undefined
      : error === 'required'
        ? t(row.scope === 'category' ? 'error.category-required' : 'error.scope-id-required')
        : error === 'duplicate'
          ? t('error.page-duplicate')
          : t('error.scope-id-format');
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3">
      <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <Select
          label={t('page-scope', { n: index + 1 })}
          value={row.scope}
          options={PAGE_SCOPES.map((scope) =>
            UNSERVED_PAGE_SCOPES.includes(scope)
              ? {
                  value: scope,
                  label: t('scope-not-served', { scope: t(`scope.${scope}`) }),
                  disabled: true,
                }
              : { value: scope, label: t(`scope.${scope}`) },
          )}
          onChange={(event) => {
            const next = PAGE_SCOPES.find((candidate) => candidate === event.target.value);
            onChange({ scope: next ?? 'home', scopeId: '', includeSubcategories: false });
          }}
        />
        {needsId ? (
          <TextField
            label={t(`scope-id.${row.scope}`)}
            optionalLabel={
              row.scope === 'product' || (row.scope === 'category' && !row.includeSubcategories)
                ? t('optional')
                : undefined
            }
            value={row.scopeId}
            autoComplete="off"
            spellCheck={false}
            error={errorText}
            help={t('scope-id-help')}
            onChange={(event) => onChange({ scopeId: event.target.value })}
          />
        ) : null}
      </div>
      {row.scope === 'category' && (row.scopeId.trim() !== '' || row.includeSubcategories) ? (
        <SwitchRow
          label={t('subcategories')}
          checked={row.includeSubcategories}
          onCheckedChange={(checked) => onChange({ includeSubcategories: checked })}
        />
      ) : null}
      {UNSERVED_PAGE_SCOPES.includes(row.scope) ? (
        <p className="text-sm text-attention-fg">{t('scope-not-served-note')}</p>
      ) : null}
      {!needsId && errorText !== undefined ? (
        <p role="alert" className="text-sm text-critical-fg">
          {errorText}
        </p>
      ) : null}
      {!disabled && count > 1 ? (
        <button
          type="button"
          onClick={onRemove}
          className="self-start text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t('remove-page', { n: index + 1 })}
        </button>
      ) : null}
    </div>
  );
}
