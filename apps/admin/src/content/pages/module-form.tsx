'use client';

import { Button, FileButton, Icon, IconButton, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { prepareImage } from '../../categories/image-prepare.ts';
import { IMAGE_KEYS } from '../slides/slide-types.ts';
import {
  BLANK_BLOCKS,
  BLOCK_TYPES,
  MODULE_SCHEMAS,
  SHELF_SOURCES_V1,
  getAt,
  moved,
  pathText,
  setAt,
  type FieldSpec,
  type Path,
} from './module-schema.ts';

/** The API's problems of a save, by path (`config.items[0].text`), as codes. */
export type FieldCodes = ReadonlyMap<string, string>;

/** What a module picture needs to upload itself to the slide library; absent: ready-made only. */
export interface PictureUpload {
  readonly csrfToken: string;
}

interface Ctx {
  readonly draft: Record<string, unknown>;
  readonly errors: FieldCodes;
  readonly set: (path: Path, value: unknown) => void;
  readonly upload?: PictureUpload | undefined;
  /** The pictures uploaded from this device in this visit, by library id. */
  readonly previews: Map<string, string>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The settings form of one module. `draft` is the module's settings; `onChange` gets a copy. */
export function ModuleForm({
  module,
  draft,
  errors,
  onChange,
  upload,
}: {
  readonly module: string;
  readonly draft: Record<string, unknown>;
  readonly errors: FieldCodes;
  readonly onChange: (next: Record<string, unknown>) => void;
  /** The reader may upload pictures (storefront.slide.edit): the picture fields offer it. */
  readonly upload?: PictureUpload | undefined;
}) {
  const previews = useRef(new Map<string, string>()).current;
  const ctx: Ctx = {
    previews,
    draft,
    errors,
    set: (path, value) => onChange(setAt(draft, path, value)),
    upload,
  };
  return (
    <div className="flex flex-col gap-4">
      {(MODULE_SCHEMAS[module] ?? []).map((spec) => (
        <Field key={spec.key} spec={spec} path={[spec.key]} ctx={ctx} />
      ))}
    </div>
  );
}

function useErrorText() {
  const t = useTranslations('content.pages.editor.error');
  return (code: string | undefined, max?: number, kind?: string): string | undefined => {
    if (code === undefined) return undefined;
    if (code === 'required') return t('required');
    if (code === 'length') return kind === 'link' ? t('link') : t('length', { max: max ?? 0 });
    if (code === 'format') return t(kind === 'link' ? 'link' : 'format');
    return t('other');
  };
}

function useLabels() {
  const t = useTranslations('content.pages.editor');
  return {
    label: (key: string) => t(`field.${key}`),
    help: (key: string) => (t.has(`field.${key}-help`) ? t(`field.${key}-help`) : undefined),
    option: (key: string, value: string) =>
      t.has(`option.${key}.${value}`) ? t(`option.${key}.${value}`) : value,
    t,
  };
}

function Field({
  spec,
  path,
  ctx,
}: {
  readonly spec: FieldSpec;
  readonly path: Path;
  readonly ctx: Ctx;
}) {
  const { label, help, option, t } = useLabels();
  const errorText = useErrorText();
  const at = pathText(['config', ...path]);
  const value = getAt(ctx.draft, path);
  const code = ctx.errors.get(at);
  switch (spec.kind) {
    case 'text':
      return (
        <TextField
          label={label(spec.key)}
          value={text(value)}
          autoComplete="off"
          error={errorText(code, spec.max)}
          help={help(spec.key) ?? t('hint-max', { max: spec.max })}
          {...(spec.optional === true ? { optionalLabel: t('optional') } : {})}
          onChange={(event) => ctx.set(path, event.target.value)}
        />
      );
    case 'link':
      return (
        <TextField
          label={label(spec.key)}
          value={text(value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          dir="ltr"
          error={errorText(code, undefined, 'link')}
          help={t('hint-link')}
          {...(spec.optional === true ? { optionalLabel: t('optional') } : {})}
          onChange={(event) => ctx.set(path, event.target.value)}
        />
      );
    case 'int':
      return (
        <TextField
          label={label(spec.key)}
          type="number"
          inputMode="numeric"
          min={spec.min}
          max={spec.max}
          value={typeof value === 'number' ? String(value) : text(value)}
          error={
            code === undefined ? undefined : t('error.range', { min: spec.min, max: spec.max })
          }
          help={t('hint-range', { min: spec.min, max: spec.max })}
          onChange={(event) => {
            const next = event.target.value;
            ctx.set(path, next === '' ? '' : Number(next));
          }}
        />
      );
    case 'choice': {
      const words = spec.labelKey ?? spec.key;
      return (
        <Select
          label={label(words)}
          value={
            (typeof value === 'number' ? String(value) : text(value)) ||
            spec.default ||
            spec.options[0] ||
            ''
          }
          options={spec.options.map((entry) => ({ value: entry, label: option(words, entry) }))}
          error={code === undefined ? undefined : t('error.other')}
          {...(help(words) === undefined ? {} : { help: help(words) })}
          onChange={(event) =>
            ctx.set(path, spec.numeric === true ? Number(event.target.value) : event.target.value)
          }
        />
      );
    }
    case 'image':
      return <ImageField spec={spec} path={path} ctx={ctx} />;
    case 'source':
      return <SourceField path={path} ctx={ctx} />;
    case 'spans':
      return (
        <SpansField
          label={label(spec.key)}
          path={path}
          ctx={ctx}
          optional={spec.optional === true}
        />
      );
    case 'blocks':
      return <BlocksField path={path} ctx={ctx} />;
    case 'list':
      return <ListField spec={spec} path={path} ctx={ctx} />;
  }
}

/** Up, down and remove for one row of a list. */
function RowTools({
  index,
  count,
  min,
  onMove,
  onRemove,
  name,
}: {
  readonly index: number;
  readonly count: number;
  readonly min: number;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly name: string;
}) {
  const t = useTranslations('content.pages.editor.tools');
  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        icon="chevron-up"
        label={t('up', { name })}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      />
      <IconButton
        icon="chevron-down"
        label={t('down', { name })}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      />
      <IconButton
        icon="trash"
        label={t('remove', { name })}
        disabled={count <= min}
        onClick={onRemove}
      />
    </div>
  );
}

/** The small picture of a closed row: the one just uploaded, or a sign that it has one. */
function RowPicture({
  image,
  previews,
}: {
  readonly image: string | undefined;
  readonly previews: ReadonlyMap<string, string>;
}) {
  if (image === undefined || image === '') return null;
  const url = previews.get(image);
  return url === undefined ? (
    <Icon name="image" className="shrink-0 text-icon" />
  ) : (
    <img src={url} alt="" className="size-7 shrink-0 rounded-sm object-cover" />
  );
}

/** Rows of a list at `path`, each in a fieldset, with move and remove, and Add under them. */
function Rows({
  path,
  ctx,
  min,
  max,
  blank,
  legend,
  addLabel,
  children,
  name,
  folded,
}: {
  readonly path: Path;
  readonly ctx: Ctx;
  readonly min: number;
  readonly max: number;
  readonly blank: () => unknown;
  readonly legend: string;
  readonly addLabel: string;
  readonly name: (index: number) => string;
  readonly children: (index: number) => React.ReactNode;
  /**
   * With this, a list of more than two rows is folded, one row open at a time: what names a
   * closed row, and its picture.
   */
  readonly folded?: (index: number) => { readonly title: string; readonly image?: string };
}) {
  const t = useTranslations('content.pages.editor');
  const rows = list(getAt(ctx.draft, path));
  const code = ctx.errors.get(pathText(['config', ...path]));
  const id = useId();
  const [openRow, setOpenRow] = useState<number | null>(null);
  const folds = folded !== undefined && rows.length > 2;
  // A row the API refused is open and stays open until a save passes.
  const refused = (index: number): boolean => {
    const at = pathText(['config', ...path, index]);
    return [...ctx.errors.keys()].some((key) => key === at || key.startsWith(`${at}.`));
  };
  const move = (index: number, by: -1 | 1) => {
    if (openRow === index) setOpenRow(index + by);
    else if (openRow === index + by) setOpenRow(index);
    ctx.set(path, moved(rows, index, by));
  };
  const remove = (index: number) => {
    if (openRow !== null && openRow >= index) {
      setOpenRow(openRow === index ? null : openRow - 1);
    }
    ctx.set(
      path,
      rows.filter((_row, position) => position !== index),
    );
  };
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium text-fg">{legend}</legend>
      {code === undefined ? null : (
        <p role="alert" className="text-sm text-critical-fg">
          {t(code === 'required' ? 'error.list-required' : 'error.other')}
        </p>
      )}
      {rows.map((_, index) => {
        const forced = folds && refused(index);
        const open = !folds || forced || openRow === index;
        const head = folds ? folded(index) : null;
        const bodyId = `${id}-${index}`;
        return (
          <div
            // Rows have no id of their own; the position is the identity while editing.
            key={index}
            className={`flex min-w-0 flex-col gap-3 rounded-md border border-line bg-muted/40 px-3 ${
              folds ? 'py-1' : 'py-3'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              {head === null ? (
                <p className="text-sm font-medium text-fg">{name(index)}</p>
              ) : (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={bodyId}
                  aria-disabled={forced || undefined}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-sm text-start text-sm font-medium text-fg focus-visible:outline-2 focus-visible:outline-focus"
                  onClick={() => {
                    if (!forced) setOpenRow(openRow === index ? null : index);
                  }}
                >
                  <Icon
                    name={open ? 'chevron-down' : 'chevron-right'}
                    className={open ? undefined : 'rtl:-scale-x-100'}
                  />
                  <RowPicture image={head.image} previews={ctx.previews} />
                  <span className="min-w-0 truncate">{head.title || name(index)}</span>
                </button>
              )}
              <RowTools
                index={index}
                count={rows.length}
                min={min}
                name={name(index)}
                onMove={(by) => move(index, by)}
                onRemove={() => remove(index)}
              />
            </div>
            {/* Hidden, not removed: an upload under way keeps its place. */}
            <div
              id={bodyId}
              className={open ? `flex min-w-0 flex-col gap-3 ${folds ? 'pb-2' : ''}` : 'hidden'}
            >
              {children(index)}
            </div>
          </div>
        );
      })}
      <div>
        <Button
          variant="secondary"
          disabled={rows.length >= max}
          onClick={() => {
            // A new row is the one being written.
            setOpenRow(rows.length);
            ctx.set(path, [...rows, blank()]);
          }}
        >
          {addLabel}
        </Button>
        {rows.length >= max ? (
          <p className="mt-1 text-sm text-fg-muted">{t('list-full', { max })}</p>
        ) : null}
      </div>
    </fieldset>
  );
}

function ListField({
  spec,
  path,
  ctx,
}: {
  readonly spec: Extract<FieldSpec, { kind: 'list' }>;
  readonly path: Path;
  readonly ctx: Ctx;
}) {
  const { label, t } = useLabels();
  return (
    <Rows
      path={path}
      ctx={ctx}
      folded={(index) => {
        const row = getAt(ctx.draft, [...path, index]);
        return {
          title:
            text(getAt(row, ['title'])) ||
            text(getAt(row, ['question'])) ||
            text(getAt(row, ['text'])),
          image: text(getAt(row, ['image', 'ref'])),
        };
      }}
      min={spec.min}
      max={spec.max}
      blank={() => structuredClone(spec.blank)}
      legend={label(spec.key)}
      addLabel={t('add-item')}
      name={(index) => t('item', { n: index + 1 })}
    >
      {(index) => (
        <>
          {spec.item.map((entry) => (
            <Field key={entry.key} spec={entry} path={[...path, index, entry.key]} ctx={ctx} />
          ))}
        </>
      )}
    </Rows>
  );
}

/** Plain text in parts, each part optionally a link: the shape of every paragraph of a module. */
function SpansField({
  label,
  path,
  ctx,
  optional = false,
}: {
  readonly label: string;
  readonly path: Path;
  readonly ctx: Ctx;
  /** An optional text can lose its last part: it is then left out. */
  readonly optional?: boolean;
}) {
  const { t } = useLabels();
  const errorText = useErrorText();
  const rows = list(getAt(ctx.draft, path));
  return (
    <Rows
      path={path}
      ctx={ctx}
      min={optional ? 0 : 1}
      max={20}
      blank={() => ({ text: '' })}
      legend={label}
      addLabel={t('add-part')}
      name={(index) => t('part', { n: index + 1 })}
    >
      {(index) => (
        <>
          <TextField
            label={t('field.text')}
            value={text(getAt(rows[index], ['text']))}
            autoComplete="off"
            error={errorText(ctx.errors.get(pathText(['config', ...path, index, 'text'])), 1000)}
            help={t('hint-max', { max: 1000 })}
            onChange={(event) => ctx.set([...path, index, 'text'], event.target.value)}
          />
          <TextField
            label={t('field.href')}
            value={text(getAt(rows[index], ['href']))}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            optionalLabel={t('optional')}
            error={errorText(
              ctx.errors.get(pathText(['config', ...path, index, 'href'])),
              undefined,
              'link',
            )}
            help={t('hint-link')}
            onChange={(event) => ctx.set([...path, index, 'href'], event.target.value)}
          />
        </>
      )}
    </Rows>
  );
}

function BlocksField({ path, ctx }: { readonly path: Path; readonly ctx: Ctx }) {
  const { label, option, t } = useLabels();
  const errorText = useErrorText();
  const blocks = list(getAt(ctx.draft, path));
  return (
    <Rows
      path={path}
      ctx={ctx}
      min={1}
      max={40}
      blank={() => structuredClone(BLANK_BLOCKS.paragraph)}
      folded={(index) => {
        const block = blocks[index];
        return {
          title:
            text(getAt(block, ['text'])) ||
            text(getAt(block, ['spans', 0, 'text'])) ||
            text(getAt(block, ['items', 0, 0, 'text'])),
        };
      }}
      legend={label('blocks')}
      addLabel={t('add-block')}
      name={(index) => t('block', { n: index + 1 })}
    >
      {(index) => {
        const block = blocks[index];
        const type = text(getAt(block, ['type'])) || 'paragraph';
        const here: Path = [...path, index];
        return (
          <>
            <Select
              label={t('field.type')}
              value={type}
              options={BLOCK_TYPES.map((entry) => ({
                value: entry,
                label: option('type', entry),
              }))}
              onChange={(event) => {
                const next = event.target.value as (typeof BLOCK_TYPES)[number];
                ctx.set(here, structuredClone(BLANK_BLOCKS[next]));
              }}
            />
            {type === 'heading' ? (
              <>
                <Select
                  label={t('field.level')}
                  value={getAt(block, ['level']) === 3 ? '3' : '2'}
                  options={['2', '3'].map((entry) => ({
                    value: entry,
                    label: option('level', entry),
                  }))}
                  onChange={(event) => ctx.set([...here, 'level'], Number(event.target.value))}
                />
                <TextField
                  label={t('field.text')}
                  value={text(getAt(block, ['text']))}
                  autoComplete="off"
                  error={errorText(ctx.errors.get(pathText(['config', ...here, 'text'])), 160)}
                  help={t('hint-max', { max: 160 })}
                  onChange={(event) => ctx.set([...here, 'text'], event.target.value)}
                />
              </>
            ) : null}
            {type === 'paragraph' ? (
              <SpansField label={t('field.spans')} path={[...here, 'spans']} ctx={ctx} />
            ) : null}
            {type === 'list' ? (
              <Rows
                path={[...here, 'items']}
                ctx={ctx}
                min={1}
                max={30}
                blank={() => [{ text: '' }]}
                legend={t('field.items')}
                addLabel={t('add-item')}
                name={(position) => t('item', { n: position + 1 })}
              >
                {(position) => (
                  <SpansField
                    label={t('field.spans')}
                    path={[...here, 'items', position]}
                    ctx={ctx}
                  />
                )}
              </Rows>
            ) : null}
          </>
        );
      }}
    </Rows>
  );
}

function ImageField({
  spec,
  path,
  ctx,
}: {
  readonly spec: Extract<FieldSpec, { kind: 'image' }>;
  readonly path: Path;
  readonly ctx: Ctx;
}) {
  const { label } = useLabels();
  const errorText = useErrorText();
  const at = pathText(['config', ...path]);
  return (
    <ImageInputs
      legend={label(spec.key)}
      optional={spec.optional === true}
      image={getAt(ctx.draft, path)}
      refError={errorText(ctx.errors.get(`${at}.ref`) ?? ctx.errors.get(at))}
      altError={errorText(ctx.errors.get(`${at}.alt`), 160)}
      onChange={(next) => ctx.set(path, next)}
      previews={ctx.previews}
      {...(ctx.upload === undefined || spec.shape === undefined
        ? {}
        : { upload: { ...ctx.upload, shape: spec.shape } })}
    />
  );
}

/** A library picture's id is a UUID; a ready-made key never is. */
const LIBRARY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const IMAGE_TYPES = 'image/jpeg,image/png,image/webp';

/** The width of a picture file in pixels, or null when this browser cannot tell. */
async function widthOf(file: File): Promise<number | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width } = bitmap;
    bitmap.close();
    return width;
  } catch {
    return null;
  }
}

/** The picture upload's refusals by the API's file code; the rest read as a plain failure. */
const UPLOAD_ERRORS: Readonly<Record<string, string>> = {
  'file.unsupported-type': 'type',
  'file.too-large': 'too-large',
  'file.too-small': 'too-small',
  'file.too-many-pixels': 'too-many-pixels',
  'file.unreadable': 'unreadable',
  'access.denied': 'denied',
};

interface UploadSetup extends PictureUpload {
  readonly shape: 'wide' | 'wide-phone' | 'tall';
}

/**
 * A picture and its description (alt text, required with a picture): a ready-made one, or, when
 * the reader may upload (page editor 2.4), a file sent to the slide library (the one existing
 * upload route). Also used by the page settings for the share image, with no upload. `onChange`
 * gets `{ ref, alt }` as typed so far.
 */
export function ImageInputs({
  legend,
  optional,
  image,
  refError,
  altError,
  onChange,
  upload,
  previews,
}: {
  readonly legend: string;
  readonly optional: boolean;
  readonly image: unknown;
  readonly refError?: string | undefined;
  readonly altError?: string | undefined;
  readonly onChange: (next: { readonly ref: string; readonly alt: string }) => void;
  readonly upload?: UploadSetup;
  /** Where to keep what was uploaded, to show it again (also on a closed list row). */
  readonly previews?: Map<string, string>;
}) {
  const t = useTranslations('content.pages.editor');
  const names = useTranslations('content.slides.editor');
  const ref = text(getAt(image, ['ref']));
  const alt = text(getAt(image, ['alt']));
  const known = (IMAGE_KEYS as readonly string[]).includes(ref);
  const uploaded = LIBRARY_ID.test(ref);
  const options = [
    ...IMAGE_KEYS.map((key) => ({ value: key, label: names(`image-key.${key}`) })),
    // An image the template put there (or another set) stays selectable as it is.
    ...(ref === '' || known
      ? []
      : [{ value: ref, label: uploaded ? t('image-uploaded') : t('image-other', { key: ref }) }]),
  ];
  const [main, setMain] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const own = useRef(new Map<string, string>()).current;
  const store = previews ?? own;
  const preview = store.get(ref);
  const [width, setWidth] = useState<number | null>(null);

  async function send(desktop: File, phone: File | null) {
    if (upload === undefined) return;
    setBusy(true);
    setFailure(null);
    setWidth(null);
    const wide = await prepareImage(desktop);
    const tall = phone === null ? null : await prepareImage(phone);
    const refused = [wide, tall].find((entry) => entry !== null && entry.kind === 'refused');
    if (refused !== undefined && refused !== null && refused.kind === 'refused') {
      setBusy(false);
      setFailure(refused.reason);
      return;
    }
    if (wide.kind !== 'ready') return;
    const body: Record<string, string> =
      upload.shape === 'tall'
        ? { desktop: wide.data, mobile: wide.data }
        : tall !== null && tall.kind === 'ready'
          ? { desktop: wide.data, mobile: tall.data }
          : { desktop: wide.data };
    const answer = await callApi<{ readonly imageId: string }>(
      'POST',
      'storefront/admin/slide-images',
      body,
      upload.csrfToken,
    );
    setBusy(false);
    if (answer.ok) {
      // A data address: the panel's policy lets a picture come from itself or from data, not blob.
      store.set(answer.body.imageId, `data:image/jpeg;base64,${wide.data}`);
      onChange({ ref: answer.body.imageId, alt });
      return;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    else {
      // Only the main picture's width is told: a refusal of the phone picture has another minimum.
      setWidth(
        answer.failure.code === 'file.too-small' && phone === null ? await widthOf(desktop) : null,
      );
      setFailure(
        answer.failure.status === 403
          ? 'denied'
          : (UPLOAD_ERRORS[answer.failure.code] ??
              (answer.failure.code === 'validation.failed' ? 'unreadable' : 'other')),
      );
    }
  }

  const pickMain = (files: FileList | null) => {
    const file = files?.[0];
    if (file === undefined) return;
    setMain(file);
    void send(file, null);
  };
  const pickPhone = (files: FileList | null) => {
    const file = files?.[0];
    if (file === undefined) return;
    if (main === null) {
      setFailure('need-main');
      return;
    }
    void send(main, file);
  };

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium text-fg">
        {legend}
        {optional ? (
          <span className="ms-1 font-normal text-fg-muted">({t('optional')})</span>
        ) : null}
      </legend>
      <Select
        label={t(upload === undefined ? 'field.image-ref' : 'field.image-ref-upload')}
        value={ref}
        placeholder={optional ? t('image-none') : t('image-choose')}
        options={options}
        help={t(upload === undefined ? 'image-help' : 'image-help-upload')}
        error={refError}
        onChange={(event) => onChange({ ref: event.target.value, alt })}
      />
      {upload === undefined ? null : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <FileButton accept={IMAGE_TYPES} disabled={busy} onFiles={pickMain}>
              {t('upload.choose')}
            </FileButton>
            {upload.shape === 'wide-phone' ? (
              <FileButton accept={IMAGE_TYPES} disabled={busy} onFiles={pickPhone}>
                {t('upload.choose-phone')}
              </FileButton>
            ) : null}
            {busy ? (
              <span role="status" className="text-sm text-fg-muted">
                {t('upload.busy')}
              </span>
            ) : null}
          </div>
          <p className="m-0 text-sm text-fg-muted">{t(`upload.help-${upload.shape}`)}</p>
          {failure === null ? null : (
            <p role="alert" className="m-0 text-sm text-critical-fg">
              {failure === 'too-small' && width !== null
                ? t('upload.error.too-small-width', { width })
                : t(`upload.error.${failure}`)}
            </p>
          )}
          {preview === undefined ? null : (
            // The picture just chosen, from this device; after a reload only the description shows.
            <img
              src={preview}
              alt=""
              className="h-24 w-auto max-w-full self-start rounded-md object-cover"
            />
          )}
        </div>
      )}
      {ref === '' && altError === undefined ? null : (
        <TextField
          label={t('field.image-alt')}
          value={alt}
          autoComplete="off"
          error={altError}
          help={t('image-alt-help')}
          onChange={(event) => onChange({ ref, alt: event.target.value })}
        />
      )}
    </fieldset>
  );
}

/** Where a shelf takes its products from: v1 offers three; another one already set is kept. */
function SourceField({ path, ctx }: { readonly path: Path; readonly ctx: Ctx }) {
  const { label, option, t } = useLabels();
  const kind = text(getAt(ctx.draft, [...path, 'kind'])) || 'bestsellers';
  const offered: readonly string[] = (SHELF_SOURCES_V1 as readonly string[]).includes(kind)
    ? SHELF_SOURCES_V1
    : [...SHELF_SOURCES_V1, kind];
  const at = pathText(['config', ...path]);
  const code = ctx.errors.get(at) ?? ctx.errors.get(`${at}.kind`);
  return (
    <>
      <Select
        label={label('source')}
        value={kind}
        options={offered.map((entry) => ({ value: entry, label: option('source', entry) }))}
        error={code === undefined ? undefined : t('error.other')}
        help={
          (SHELF_SOURCES_V1 as readonly string[]).includes(kind)
            ? t(`source-help.${kind}`)
            : t('source-kept')
        }
        onChange={(event) => ctx.set(path, { kind: event.target.value })}
      />
    </>
  );
}
