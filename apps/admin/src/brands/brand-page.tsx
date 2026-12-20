'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  FileButton,
  FilterChip,
  LinkButton,
  PageHeader,
  Select,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { When } from '../shared/when.tsx';
import { BrandBulkDialog } from './brand-bulk-dialog.tsx';
import { BrandConfirmDialog, type ConfirmKind } from './brand-confirm-dialog.tsx';
import { BrandHistory } from './brand-history.tsx';
import { uploadProblemOf, type BrandProblem } from './brand-errors.ts';
import {
  EMPTY_FORM,
  addAlias,
  bodyOf,
  checkForm,
  fieldsOf,
  formOf,
  sameAliases,
  sameContent,
  type BrandFormState,
  type FieldErrors,
  type FieldName,
} from './brand-form.ts';
import { COUNTRY_CODES } from './country-codes.ts';
import {
  ALIAS_MAX,
  ALT_MAX,
  API_BRANDS,
  API_BRAND_IMAGES,
  API_UNLINKED,
  BRANDS_PATH,
  IMAGE_ACCEPT,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  NAME_MAX,
  SUMMARY_MAX,
  brandPath,
  previewUrl,
  productsHref,
  type AliasesAnswer,
  type BrandDetail,
  type BrandListRow,
  type BrandPicture,
  type BrandSlot,
  type BrandStatus,
  type BrandWrap,
  type UnlinkedLinkAnswer,
} from './types.ts';
import { useBrandCall } from './use-brand-call.ts';

const STATUS_TONE: Record<BrandStatus, 'success' | 'attention' | 'neutral'> = {
  active: 'success',
  draft: 'attention',
  archived: 'neutral',
};

/** The picture's base64 without the data-URL prefix, or null when the file cannot be read. */
function base64Of(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const comma = text.indexOf(',');
      resolve(comma < 0 ? null : text.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

/** The brand as a list row, for the shared Merge into… dialog (one row). */
const rowOf = (brand: BrandDetail): BrandListRow => ({
  ...brand,
  actions: [],
  productCount: brand.publishedProductCount,
  sellerCount: brand.sellerCount,
  aliasCount: brand.aliases.length,
});

type PageDialog =
  { readonly kind: 'confirm'; readonly action: ConfirmKind } | { readonly kind: 'merge' };

/**
 * One brand's page (brands v2 phase 2), or a new brand on /catalog/brands/new. The cards are
 * Details, Logo and header, and Other spellings, with Products and Status at the side; one Save bar
 * saves them all: the content first (create or edit, with the version seen), then the other
 * spellings by their own route. A picture is uploaded when chosen and takes effect only when the
 * page is saved. A proposal is approved or turned down from the header. The address can change only
 * while the brand is new or a proposal. Without `catalog.brand.edit`, or for an archived brand, the
 * page is read-only. The History card comes with phase 5.
 */
export function BrandPage({
  brand,
  canEdit,
  csrfToken,
  zone,
  storefrontOrigin,
  fromName = null,
}: {
  /** The brand as read on the server; null on /new. */
  readonly brand: BrandDetail | null;
  /**
   * On /new from the Unlinked names page (phase 3, «Create brand…»): the typed name fills the name,
   * and after the brand is created that name is linked to it (aliases and products).
   */
  readonly fromName?: { readonly name: string; readonly nameKey: string } | null;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly zone: string;
  readonly storefrontOrigin: string | null;
}) {
  const t = useTranslations('brands.page');
  const tf = useTranslations('brands.form');
  const tb = useTranslations('brands');
  const tr = useTranslations();
  const router = useRouter();
  // A new brand whose content is saved but whose spellings were refused: it stays on this page,
  // and the next save edits it (never creates it twice).
  const [createdId, setCreatedId] = useState<string | null>(null);
  const creating = brand === null && createdId === null;
  const editable = canEdit && brand?.status !== 'archived';
  const slugEditable = editable && (brand === null ? createdId === null : brand.status === 'draft');
  // What is saved: the page is mounted again (a new key) when the server's brand changes, so this
  // moves only when a save is part done (the content saved, the spellings refused).
  const [baseline, setBaseline] = useState<BrandFormState>(() =>
    brand === null ? EMPTY_FORM : formOf(brand),
  );
  const [version, setVersion] = useState(brand?.version ?? 0);
  const [form, setForm] = useState<BrandFormState>(() =>
    brand === null && fromName !== null ? { ...baseline, name: fromName.name } : baseline,
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<BrandProblem | null>(null);
  const [typed, setTyped] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<BrandSlot | null>(null);
  const [dialog, setDialog] = useState<PageDialog | null>(null);
  const call = useBrandCall(csrfToken);
  const names = useMemo(() => new Intl.DisplayNames(['en'], { type: 'region' }), []);
  const countries = useMemo(
    () =>
      COUNTRY_CODES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort((a, b) =>
        a.label.localeCompare(b.label, 'en'),
      ),
    [names],
  );

  const contentDirty = !sameContent(form, baseline);
  const aliasesDirty = !sameAliases(form.aliases, baseline.aliases);
  const dirty = contentDirty || aliasesDirty;
  const busy = call.pending || uploading !== null;
  const leaveGuard = useEditorLeaveGuard(dirty && editable, t('page-name'));

  const set = <K extends keyof BrandFormState>(name: K, value: BrandFormState[K]) => {
    setForm((current) => ({ ...current, [name]: value }));
    if (name !== 'aliases') setErrors((current) => ({ ...current, [name]: undefined }));
  };
  const errorOf = (name: FieldName): string | undefined => {
    const code = errors[name];
    if (code === undefined) return undefined;
    return name === 'logo' || name === 'header' ? t(`picture.error.${code}`) : tf(`error.${code}`);
  };

  async function pick(slot: BrandSlot, files: FileList | null) {
    const file = files?.[0] ?? null;
    if (file === null) return;
    const refuse = (key: string) => setErrors((current) => ({ ...current, [slot]: key }));
    setErrors((current) => ({ ...current, [slot]: undefined }));
    if (!IMAGE_TYPES.includes(file.type)) return refuse('type');
    if (file.size > MAX_IMAGE_BYTES[slot]) return refuse('too-large');
    setUploading(slot);
    const image = await base64Of(file);
    if (image === null) {
      setUploading(null);
      return refuse('unreadable');
    }
    const answer = await callApi<{ readonly slot: BrandSlot; readonly picture: BrandPicture }>(
      'POST',
      API_BRAND_IMAGES,
      { slot, image },
      csrfToken,
    );
    setUploading(null);
    if (answer.ok) {
      const { imageId, width, height } = answer.body.picture;
      set(slot, { imageId, width, height });
      return;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    else refuse(uploadProblemOf(answer.failure));
  }

  function addTyped() {
    const next = addAlias(form.aliases, typed, form.name);
    if (!next.ok) {
      setAliasError(next.error);
      return;
    }
    set('aliases', next.list);
    setTyped('');
    setAliasError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editable || busy) return;
    const found = checkForm(form, slugEditable);
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    let id = brand?.id ?? createdId;
    let seen = version;
    if (id === null || contentDirty) {
      const body = bodyOf(form, slugEditable);
      const answer =
        id === null
          ? await call.run<BrandWrap>('POST', API_BRANDS, body)
          : await call.run<BrandWrap>('PUT', `${API_BRANDS}/${id}`, { ...body, version });
      if (!answer.ok) {
        if (answer.problem !== null) {
          setProblem(answer.problem);
          setErrors(fieldsOf(answer.problem.fields, answer.problem.blockedFields));
        }
        return;
      }
      id = answer.body.brand.id;
      if (brand === null) setCreatedId(id);
      seen = answer.body.brand.version;
      setVersion(seen);
      setBaseline((current) => ({ ...form, aliases: current.aliases }));
    }
    if (id === null) return;
    let linked: AliasesAnswer | null = null;
    if (aliasesDirty) {
      const answer = await call.run<AliasesAnswer>('PUT', `${API_BRANDS}/${id}/aliases`, {
        version: seen,
        aliases: form.aliases,
      });
      if (!answer.ok) {
        // The problem and the typed spellings stay; a new brand is saved already (see above).
        if (answer.problem !== null) setProblem(answer.problem);
        return;
      }
      linked = answer.body;
    }
    toast.success(
      creating
        ? tb('done.created', { name: form.name.trim() })
        : tb('done.saved', { name: form.name.trim() }),
    );
    if (linked !== null && linked.productsLinked > 0) {
      toast.success(
        t(linked.moreToLink ? 'aliases.linked-more' : 'aliases.linked', {
          count: linked.productsLinked,
        }),
      );
    }
    if (brand === null && fromName !== null) await linkTypedName(id, fromName.nameKey);
    if (brand === null) router.replace(brandPath(id));
    else router.refresh();
  }

  // After «Create brand…»: the typed name's spellings become aliases and its products get the brand.
  async function linkTypedName(id: string, nameKey: string) {
    const answer = await callApi<UnlinkedLinkAnswer>(
      'POST',
      `${API_UNLINKED}/link`,
      { nameKey, brandId: id },
      csrfToken,
    );
    if (answer.ok) {
      toast.success(tb('unlinked.linked-after-create', { count: answer.body.productsLinked }));
    } else if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      toast.error(tb('unlinked.link-after-create-failed'));
    }
  }

  const done = (message: string) => {
    setDialog(null);
    toast.success(message);
    router.refresh();
  };
  const stale = () => {
    setDialog(null);
    setProblem(null);
    router.refresh();
  };

  const title = brand === null ? (createdId === null ? t('title-new') : baseline.name) : brand.name;
  const actions =
    brand === null ? null : (
      <div className="flex flex-wrap items-center gap-2">
        {brand.status === 'active' && storefrontOrigin !== null ? (
          <LinkButton
            variant="secondary"
            href={`${storefrontOrigin}/brands/${brand.slug}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {tb('list.actions.site')}
          </LinkButton>
        ) : null}
        {canEdit && brand.status === 'draft' ? (
          <>
            <Button
              variant="secondary"
              disabled={dirty}
              onClick={() => setDialog({ kind: 'confirm', action: 'reject' })}
            >
              {tb('list.actions.reject')}
            </Button>
            <Button
              disabled={dirty}
              onClick={() => setDialog({ kind: 'confirm', action: 'approve' })}
            >
              {tb('list.actions.approve')}
            </Button>
          </>
        ) : null}
        {canEdit && brand.status === 'active' ? (
          <>
            <Button
              variant="secondary"
              disabled={dirty}
              onClick={() => setDialog({ kind: 'merge' })}
            >
              {tb('list.actions.merge')}
            </Button>
            <Button
              variant="secondary"
              disabled={dirty}
              onClick={() => setDialog({ kind: 'confirm', action: 'archive' })}
            >
              {tb('list.actions.archive')}
            </Button>
          </>
        ) : null}
      </div>
    );

  const pictureRow = (slot: BrandSlot) => {
    const picture = form[slot];
    const loading = uploading === slot;
    const error = errorOf(slot);
    const helpId = `brand-${slot}-help`;
    const errorId = `brand-${slot}-error`;
    return (
      <div className="flex flex-col gap-2" role="group" aria-labelledby={`brand-${slot}-label`}>
        <span id={`brand-${slot}-label`} className="text-sm font-medium text-fg">
          {t(`picture.${slot}.label`)}
        </span>
        {picture === null ? (
          <span className="text-sm text-fg-muted">{t('picture.none')}</span>
        ) : (
          <img
            src={previewUrl(slot, picture.imageId)}
            alt={slot === 'logo' ? t('picture.logo.preview') : t('picture.header.preview')}
            className={
              slot === 'logo'
                ? 'max-h-24 max-w-48 self-start rounded-md border border-line bg-surface p-2'
                : 'aspect-[4/1] w-full max-w-xl rounded-md border border-line object-cover'
            }
          />
        )}
        <p id={helpId} className="m-0 text-sm text-fg-muted">
          {t(`picture.${slot}.help`)}
        </p>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <FileButton
              accept={IMAGE_ACCEPT}
              disabled={busy}
              aria-describedby={error === undefined ? helpId : `${helpId} ${errorId}`}
              onFiles={(files) => void pick(slot, files)}
            >
              {loading
                ? t('picture.uploading')
                : picture === null
                  ? t(`picture.${slot}.choose`)
                  : t('picture.replace')}
            </FileButton>
            {picture === null ? null : (
              <Button variant="secondary" disabled={busy} onClick={() => set(slot, null)}>
                {t('picture.remove')}
              </Button>
            )}
          </div>
        ) : null}
        {error === undefined ? null : (
          <p id={errorId} className="m-0 text-sm text-critical-fg" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-start gap-1">
        <BackLink href={BRANDS_PATH} label={tb('back-to-brands')} />
        <PageHeader
          title={title}
          badges={
            brand === null ? null : (
              <Badge tone={STATUS_TONE[brand.status]}>{tb(`status.${brand.status}`)}</Badge>
            )
          }
          actions={actions}
          className="w-full"
        />
      </div>
      {brand?.status === 'archived' ? (
        <Banner tone="info">
          {brand.mergedIntoId === null
            ? t('archived')
            : t('merged', { name: brand.mergedIntoName ?? tb('merged-into') })}
        </Banner>
      ) : null}
      {brand === null && createdId === null && fromName !== null ? (
        <Banner tone="info">{tb('unlinked.from-name', { name: fromName.name })}</Banner>
      ) : null}
      {createdId === null ? null : <Banner tone="info">{t('created-spellings-left')}</Banner>}
      {problem === null ? null : (
        <Banner tone="critical">
          <p className="m-0">{tr(problem.key)}</p>
          {problem.others.length === 0 ? null : (
            <ul className="mt-2 list-disc ps-5">
              {problem.others.map((other) => (
                <li key={other.id} className="break-words">
                  <a className="text-link underline" href={brandPath(other.id)}>
                    {other.name}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {problem.reload ? (
            <Button className="mt-2" variant="secondary" onClick={stale}>
              {t('reload')}
            </Button>
          ) : null}
        </Banner>
      )}
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void save(event)}
        noValidate
        aria-label={t('page-name')}
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card title={t('details')}>
              <TextField
                name="name"
                label={tf('name')}
                value={form.name}
                maxLength={NAME_MAX}
                readOnly={!editable}
                error={errorOf('name')}
                {...(!slugEditable && brand !== null && form.name.trim() !== brand.name
                  ? { help: t('rename-keeps-address') }
                  : {})}
                autoComplete="off"
                onChange={(event) => set('name', event.target.value)}
              />
              <TextField
                name="slug"
                label={tf('slug')}
                help={slugEditable ? tf('slug-help') : tf('slug-locked')}
                prefix="/brands/"
                value={form.slug}
                disabled={!slugEditable}
                error={errorOf('slug')}
                autoComplete="off"
                onChange={(event) => set('slug', event.target.value)}
              />
              <TextAreaField
                name="summary"
                label={tf('summary')}
                optionalLabel={tf('optional')}
                rows={3}
                value={form.summary}
                maxLength={SUMMARY_MAX}
                readOnly={!editable}
                error={errorOf('summary')}
                onChange={(event) => set('summary', event.target.value)}
              />
              <Select
                label={tf('origin')}
                placeholder={t('origin-none')}
                value={form.originCountry}
                disabled={!editable}
                error={errorOf('originCountry')}
                options={[{ value: '', label: t('origin-none') }, ...countries]}
                onChange={(event) => set('originCountry', event.target.value)}
              />
            </Card>
            <Card title={t('pictures')}>
              {pictureRow('logo')}
              <TextField
                name="logoAlt"
                label={tf('logo-alt')}
                help={tf('logo-alt-help')}
                value={form.logoAlt}
                maxLength={ALT_MAX}
                readOnly={!editable}
                disabled={form.logo === null}
                error={errorOf('logoAlt')}
                autoComplete="off"
                onChange={(event) => set('logoAlt', event.target.value)}
              />
              {pictureRow('header')}
            </Card>
            <Card title={t('aliases.title')}>
              <p className="m-0 text-sm text-fg-muted">{t('aliases.help', { max: ALIAS_MAX })}</p>
              {form.aliases.length === 0 ? (
                <p className="m-0 text-sm text-fg-muted">{t('aliases.none')}</p>
              ) : (
                <ul
                  className="m-0 flex list-none flex-wrap gap-2 p-0"
                  aria-label={t('aliases.title')}
                >
                  {form.aliases.map((alias) => (
                    <li key={alias} className="max-w-full">
                      {editable ? (
                        <FilterChip
                          label={alias}
                          removeLabel={t('aliases.remove', { alias })}
                          onRemove={() =>
                            set(
                              'aliases',
                              form.aliases.filter((other) => other !== alias),
                            )
                          }
                        />
                      ) : (
                        <span className="inline-flex min-h-8 items-center rounded-full bg-muted px-3 text-sm">
                          {alias}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {editable ? (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <TextField
                      name="alias"
                      label={t('aliases.add-label')}
                      value={typed}
                      maxLength={NAME_MAX}
                      error={
                        aliasError === null
                          ? undefined
                          : t(`aliases.error.${aliasError}`, { max: ALIAS_MAX })
                      }
                      autoComplete="off"
                      onChange={(event) => {
                        setTyped(event.target.value);
                        setAliasError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addTyped();
                        }
                      }}
                    />
                  </div>
                  <Button variant="secondary" onClick={addTyped}>
                    {t('aliases.add')}
                  </Button>
                </div>
              ) : null}
            </Card>
          </div>
          {brand === null ? null : (
            <div className="flex min-w-0 flex-col gap-4">
              <Card title={t('products.title')}>
                <p className="m-0">
                  {t('products.counts', {
                    products: brand.publishedProductCount,
                    sellers: brand.sellerCount,
                  })}
                </p>
                <LinkButton variant="secondary" href={productsHref(brand)}>
                  {tb('list.actions.products')}
                </LinkButton>
              </Card>
              <Card title={t('status.title')}>
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
                  <dt className="text-fg-muted">{t('status.status')}</dt>
                  <dd className="m-0">{tb(`status.${brand.status}`)}</dd>
                  {brand.proposedBySellerId === null ? null : (
                    <>
                      <dt className="text-fg-muted">{tb('proposed-by')}</dt>
                      <dd className="m-0 break-words">
                        <a
                          className="text-link underline"
                          href={`/sellers/${brand.proposedBySellerId}`}
                        >
                          {brand.proposedBySellerName ?? tb('seller-fallback')}
                        </a>
                      </dd>
                    </>
                  )}
                  {brand.mergedIntoId === null ? null : (
                    <>
                      <dt className="text-fg-muted">{tb('merged-into')}</dt>
                      <dd className="m-0 break-words">
                        <a className="text-link underline" href={brandPath(brand.mergedIntoId)}>
                          {brand.mergedIntoName ?? tb('merged-into')}
                        </a>
                      </dd>
                    </>
                  )}
                  <dt className="text-fg-muted">{t('status.created')}</dt>
                  <dd className="m-0">
                    <When iso={brand.createdAt} missing={tb('not-set')} zone={zone} />
                  </dd>
                  <dt className="text-fg-muted">{t('status.updated')}</dt>
                  <dd className="m-0">
                    <When iso={brand.updatedAt} missing={tb('not-set')} zone={zone} />
                  </dd>
                </dl>
              </Card>
              <BrandHistory
                brandId={brand.id}
                proposedBySellerName={brand.proposedBySellerName}
                reloadKey={`${brand.version}:${brand.updatedAt}`}
                zone={zone}
              />
            </div>
          )}
        </div>
        {editable ? (
          <FormSaveBar
            dirty={dirty}
            saving={busy}
            saveLabel={creating ? tf('create') : tf('save')}
            {...(creating ? { emptySummary: t('new-unsaved') } : {})}
            onDiscard={() => {
              if (creating) {
                window.location.assign(BRANDS_PATH);
                return;
              }
              setForm(baseline);
              setErrors({});
              setProblem(null);
              setTyped('');
              setAliasError(null);
            }}
          />
        ) : null}
      </form>
      {leaveGuard}
      {brand !== null && dialog?.kind === 'confirm' ? (
        <BrandConfirmDialog
          kind={dialog.action}
          brand={brand}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={stale}
          onDone={(next) => done(tb(`done.${dialog.action}`, { name: next.name }))}
        />
      ) : null}
      {brand !== null && dialog?.kind === 'merge' ? (
        <BrandBulkDialog
          kind="merge"
          rows={[rowOf(brand)]}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onFinished={() => {
            setDialog(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
