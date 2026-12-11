'use client';

import { Badge, Banner, Button, Dialog, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../api/client.ts';
import { decisionProblemOf, type DecisionProblem } from './errors.ts';
import type { PhotoTile, TileStudio } from './diff.ts';
import { TAKEDOWN_REASONS } from './types.ts';

const imageSrc = (
  productId: string,
  imageId: string,
  size: 'thumb' | 'large',
  version?: 'studio',
) =>
  `/api/catalog/admin/products/${productId}/images/${imageId}/${size}` +
  (version === undefined ? '' : `?version=${version}`);

/** The version the shop shows of a photo: the tile and View large show the same. */
const shownVersion = (tile: PhotoTile): 'studio' | undefined =>
  tile.studio?.state === 'studio' ? 'studio' : undefined;

/** The tone of a tile's studio label; it always says itself in words too. */
const STUDIO_TONE = {
  processing: 'info',
  studio: 'success',
  'original-used': 'neutral',
  unavailable: 'attention',
} as const;

/**
 * The version's photos: each tile says whether it is new, kept or taken down (in words, with an
 * outline for new ones), opens large, and, for a reviewer who may decide, can be taken down after
 * a required reason and a warning that it cannot be undone. Removed photos are counted. When the
 * photo studio ran for a photo (photo studio 3c), the tile also says what the shop shows and
 * carries the photo's quality warnings as chips; the tile and View large show the version the
 * shop shows, and Compare opens the Original and the studio version side by side.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function PhotoTiles({
  productId,
  tiles,
  removed,
  canTakeDown,
  canManageStudio = false,
  csrfToken,
}: {
  readonly productId: string;
  readonly tiles: readonly PhotoTile[];
  /** Photos of the published version that this version drops. */
  readonly removed: number;
  /** Holds catalog.product.delete: may take a photo down. */
  readonly canTakeDown: boolean;
  /** Holds catalog.product.approve: may re-process a photo and force its Original (3c, PR 2). */
  readonly canManageStudio?: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('catalog.version.photos');
  const [takenDown, setTakenDown] = useState<ReadonlySet<string>>(new Set());
  const [large, setLarge] = useState<PhotoTile | null>(null);
  const [comparedId, setComparedId] = useState<string | null>(null);
  const [target, setTarget] = useState<PhotoTile | null>(null);
  // What this page changed of a photo's studio part (a forced Original, or one lifted).
  const [studioOf, setStudioOf] = useState<ReadonlyMap<string, TileStudio>>(new Map());
  const shown = tiles.map((tile) => {
    // A photo taken down here loses its studio part, as the list shows it.
    if (takenDown.has(tile.imageId))
      return { ...tile, mark: 'taken-down' as const, studio: undefined };
    const studio = studioOf.get(tile.imageId);
    return studio === undefined ? tile : { ...tile, studio };
  });
  const compared = shown.find((tile) => tile.imageId === comparedId && tile.studio !== undefined);
  const name = (tile: PhotoTile) => t('name', { position: tile.position });

  return (
    <div className="flex flex-col gap-3">
      {shown.length === 0 ? <p className="text-fg-muted">{t('none')}</p> : null}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
        {shown.map((tile) => (
          <li
            key={tile.imageId}
            className={`flex flex-col gap-2 rounded-lg border p-2 ${
              tile.mark === 'new' ? 'border-2 border-accent' : 'border-line'
            }`}
          >
            <div className="flex aspect-square items-center justify-center overflow-hidden rounded-md bg-muted">
              {tile.mark === 'taken-down' ? (
                <span className="px-2 text-center text-sm text-fg-muted">{t('not-served')}</span>
              ) : (
                <img
                  src={imageSrc(productId, tile.imageId, 'thumb', shownVersion(tile))}
                  alt={name(tile)}
                  className="size-full object-cover"
                  loading="lazy"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-sm font-medium">{name(tile)}</span>
              <Badge
                tone={
                  tile.mark === 'new' ? 'info' : tile.mark === 'taken-down' ? 'critical' : 'neutral'
                }
              >
                {t(`mark.${tile.mark}`)}
              </Badge>
            </div>
            {tile.studio === undefined ? null : (
              <div className="flex min-w-0 flex-col gap-1 [&_span]:whitespace-normal">
                <div>
                  <Badge tone={STUDIO_TONE[tile.studio.state]}>
                    {t(`studio.tile.${tile.studio.state}`)}
                  </Badge>
                </div>
                {tile.studio.originalForced ? (
                  <div>
                    <Badge tone="neutral">{t('studio.tile-forced')}</Badge>
                  </div>
                ) : null}
                {tile.studio.flags.length === 0 ? null : (
                  <ul
                    className="flex flex-wrap gap-1"
                    aria-label={t('studio.flags-named', { name: name(tile) })}
                  >
                    {tile.studio.flags.map((flag) => (
                      <li key={flag}>
                        <Badge tone="attention">{t(`studio.chip.${flag}`)}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
                {tile.studio.looksFine && tile.studio.flags.length > 0 ? (
                  <div>
                    <Badge tone="success">{t('studio.tile-looks-fine')}</Badge>
                  </div>
                ) : null}
              </div>
            )}
            {tile.copiedFrom === undefined ? null : (
              <CopiedHint copiedFrom={tile.copiedFrom} name={name(tile)} />
            )}
            {tile.mark === 'taken-down' ? null : (
              <div className="mt-auto flex flex-col gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setLarge(tile)}
                  aria-label={t('view-named', { name: name(tile) })}
                >
                  {t('view')}
                </Button>
                {tile.studio?.comparable === true || (tile.studio && canManageStudio) ? (
                  <Button
                    variant="secondary"
                    onClick={() => setComparedId(tile.imageId)}
                    aria-label={t('studio.compare-named', { name: name(tile) })}
                  >
                    {t('studio.compare')}
                  </Button>
                ) : null}
                {canTakeDown ? (
                  <Button
                    variant="destructive"
                    onClick={() => setTarget(tile)}
                    aria-label={t('take-down-named', { name: name(tile) })}
                  >
                    {t('take-down')}
                  </Button>
                ) : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      {removed > 0 ? (
        <p className="text-sm text-fg-muted">{t('removed', { count: removed })}</p>
      ) : null}
      <Dialog
        open={large !== null}
        title={large === null ? '' : name(large)}
        onClose={() => setLarge(null)}
        actions={
          <Button variant="secondary" onClick={() => setLarge(null)}>
            {t('close')}
          </Button>
        }
      >
        {large === null ? null : (
          <img
            src={imageSrc(productId, large.imageId, 'large', shownVersion(large))}
            alt={name(large)}
            className="max-h-[70dvh] w-full rounded-md object-contain"
          />
        )}
      </Dialog>
      <CompareDialog
        productId={productId}
        tile={compared ?? null}
        name={compared === undefined ? '' : name(compared)}
        canManage={canManageStudio}
        csrfToken={csrfToken}
        onClose={() => setComparedId(null)}
        onStudio={(imageId, studio) =>
          setStudioOf((current) => new Map(current).set(imageId, studio))
        }
      />
      <TakeDownDialog
        productId={productId}
        tile={target}
        name={target === null ? '' : name(target)}
        csrfToken={csrfToken}
        onClose={() => setTarget(null)}
        onDone={(imageId) => {
          setTakenDown((current) => new Set(current).add(imageId));
          setTarget(null);
        }}
      />
    </div>
  );
}

/**
 * The Original and the studio version of one photo, side by side (on a phone too, so both are
 * seen without scrolling), each
 * captioned in words; the one the shop shows is marked by a label and a thicker border. Below
 * them, the background state and every quality warning in full.
 */
function CompareDialog({
  productId,
  tile,
  name,
  canManage,
  csrfToken,
  onClose,
  onStudio,
}: {
  readonly productId: string;
  readonly tile: PhotoTile | null;
  readonly name: string;
  /**
   * Holds catalog.product.approve: Re-process, Use original / Allow studio and, for a photo with
   * warnings, Looks fine / Undo Looks fine are offered.
   */
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The photo's studio part after a forced Original, a lifted one or a Looks fine mark. */
  readonly onStudio: (imageId: string, studio: TileStudio) => void;
}) {
  const t = useTranslations('catalog.version.photos');
  const te = useTranslations('catalog.version.error');
  const studio = tile?.studio;
  const [pending, setPending] = useState<'reprocess' | 'force' | 'looks-fine' | null>(null);
  // What the last action said, per photo: a done note or a problem.
  const [note, setNote] = useState<{ readonly imageId: string; readonly text: string } | null>(
    null,
  );
  const [failed, setFailed] = useState<{ readonly imageId: string; readonly text: string } | null>(
    null,
  );
  const busy = useRef(false);
  const versions = [
    { key: 'original', version: undefined },
    { key: 'studio', version: 'studio' },
  ] as const;

  async function act(kind: 'reprocess' | 'force' | 'looks-fine', on?: boolean) {
    // The id is put in the path of a call that changes the shop: only ever a UUID.
    if (tile === null || studio === undefined || busy.current || !UUID.test(tile.imageId)) return;
    const { imageId } = tile;
    busy.current = true;
    setPending(kind);
    setNote(null);
    setFailed(null);
    const path = `catalog/admin/products/${productId}/images/${imageId}`;
    const result =
      kind === 'reprocess'
        ? await callApi<unknown>('POST', `${path}/studio-reprocess`, {}, csrfToken)
        : kind === 'force'
          ? await callApi<unknown>('PUT', `${path}/original-forced`, { forced: on }, csrfToken)
          : await callApi<unknown>('PUT', `${path}/looks-fine`, { looksFine: on }, csrfToken);
    busy.current = false;
    setPending(null);
    if (result.ok) {
      if (kind === 'reprocess') {
        setNote({ imageId, text: t('studio.reprocess-queued') });
        return;
      }
      if (kind === 'looks-fine') {
        const marked = (result.body as { looksFine: boolean }).looksFine;
        onStudio(imageId, { ...studio, looksFine: marked });
        setNote({
          imageId,
          text: t(marked ? 'studio.looks-fine-done' : 'studio.looks-fine-undone'),
        });
        return;
      }
      const body = result.body as { forced: boolean; choice: 'studio' | 'original' };
      onStudio(imageId, {
        ...studio,
        choice: body.choice,
        originalForced: body.forced,
        state:
          studio.comparable && body.choice === 'original'
            ? 'original-used'
            : studio.comparable
              ? 'studio'
              : studio.state,
      });
      // A forced Original says itself in the lock note; only lifting it needs a word.
      setNote(body.forced ? null : { imageId, text: t('studio.allowed-done') });
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const own: Record<string, string> = {
      'studio.off': 'studio.problem.off',
      'reprocess.pending': 'studio.problem.pending',
      'image.no-warning': 'studio.problem.no-warning',
    };
    const key = own[result.failure.code];
    setFailed({
      imageId,
      text: key === undefined ? te(decisionProblemOf(result.failure)) : t(key),
    });
  }

  const here = (entry: { readonly imageId: string } | null) =>
    entry !== null && tile !== null && entry.imageId === tile.imageId;
  const close = () => {
    if (busy.current) return;
    setNote(null);
    setFailed(null);
    onClose();
  };
  return (
    <Dialog
      open={tile !== null && studio !== undefined}
      title={t('studio.compare-title', { name })}
      onClose={close}
      actions={
        <>
          {canManage && studio !== undefined ? (
            <>
              <Button
                variant="secondary"
                loading={pending === 'reprocess'}
                disabled={pending !== null}
                onClick={() => void act('reprocess')}
              >
                {t('studio.reprocess')}
              </Button>
              <Button
                variant="secondary"
                loading={pending === 'force'}
                disabled={pending !== null}
                onClick={() => void act('force', !studio.originalForced)}
              >
                {t(studio.originalForced ? 'studio.allow-studio' : 'studio.use-original')}
              </Button>
              {studio.flags.length > 0 ? (
                <Button
                  variant="secondary"
                  loading={pending === 'looks-fine'}
                  disabled={pending !== null}
                  onClick={() => void act('looks-fine', !studio.looksFine)}
                >
                  {t(studio.looksFine ? 'studio.looks-fine-undo' : 'studio.looks-fine')}
                </Button>
              ) : null}
            </>
          ) : null}
          <Button variant="secondary" onClick={close} disabled={pending !== null}>
            {t('close')}
          </Button>
        </>
      }
    >
      {tile === null || studio === undefined ? null : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{t(`studio.state.${studio.state}`)}</p>
          {here(note) ? <Banner tone="success">{note!.text}</Banner> : null}
          {here(failed) ? <Banner tone="critical">{failed!.text}</Banner> : null}
          {studio.originalForced ? <Banner tone="info">{t('studio.forced')}</Banner> : null}
          {studio.looksFine && studio.flags.length > 0 && !here(note) ? (
            <Banner tone="info">{t('studio.looks-fine-marked')}</Banner>
          ) : null}
          {studio.comparable ? (
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {versions.map(({ key, version }) => {
                const shown = studio.choice === key;
                return (
                  <figure
                    key={key}
                    className={`flex min-w-0 flex-col gap-2 rounded-md p-1 ${
                      shown ? 'border-2 border-accent' : 'border border-line'
                    }`}
                  >
                    <img
                      src={imageSrc(productId, tile.imageId, 'large', version)}
                      alt={t(`studio.alt.${key}`, { name })}
                      className="aspect-square w-full rounded-sm bg-muted object-contain"
                    />
                    <figcaption className="flex flex-wrap items-center gap-1 text-sm [&_span]:whitespace-normal">
                      <span className={shown ? 'font-medium' : 'text-fg-muted'}>
                        {t(`studio.version.${key}`)}
                      </span>
                      {shown ? <Badge tone="success">{t('studio.shown')}</Badge> : null}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          ) : null}
          <p className="text-sm">{t(`studio.background.${studio.background}`)}</p>
          {studio.flags.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('studio.no-flags')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm" aria-label={t('studio.flags')}>
              {studio.flags.map((flag) => (
                <li key={flag} className="[&_span]:whitespace-normal">
                  <Badge tone="attention">{t(`studio.flag.${flag}`)}</Badge>
                </li>
              ))}
            </ul>
          )}
          {canManage ? <p className="text-sm text-fg-muted">{t('studio.actions-help')}</p> : null}
          {canManage && studio.flags.length > 0 ? (
            <p className="text-sm text-fg-muted">{t('studio.looks-fine-help')}</p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

/**
 * The same picture was seen first on another seller's product (photo studio 3e): a chip that says
 * so in words, and a link to that product while it exists. A hint only: the seller may have the
 * right to use it (a maker's photo), so the reviewer checks.
 */
function CopiedHint({
  copiedFrom,
  name,
}: {
  readonly copiedFrom: NonNullable<PhotoTile['copiedFrom']>;
  readonly name: string;
}) {
  const t = useTranslations('catalog.version.photos.copied');
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm [&_span]:whitespace-normal">
      <div>
        <Badge tone="attention">{t('chip')}</Badge>
      </div>
      {copiedFrom.productCode === null ? (
        <p className="text-fg-muted">{t('first-seen-gone')}</p>
      ) : (
        <a
          className="font-medium text-link underline wrap-anywhere"
          href={`/catalog/products/${encodeURIComponent(copiedFrom.productId)}`}
          target="_blank"
          rel="noopener"
          aria-label={t('first-seen-named', { name, code: copiedFrom.productCode })}
        >
          {t('first-seen', { code: copiedFrom.productCode })}
        </a>
      )}
      <p className="text-fg-muted">{t('help')}</p>
    </div>
  );
}

function TakeDownDialog({
  productId,
  tile,
  name,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly productId: string;
  readonly tile: PhotoTile | null;
  readonly name: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (imageId: string) => void;
}) {
  const t = useTranslations('catalog.version.photos');
  const te = useTranslations('catalog.version.error');
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<DecisionProblem | null>(null);
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);

  const close = () => {
    if (busy.current) return;
    setReason('');
    setMissing(false);
    setProblem(null);
    onClose();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    // The id is put in the path of a call that cannot be undone: only ever a UUID.
    if (tile === null || busy.current || !UUID.test(tile.imageId)) return;
    if (reason === '') {
      setMissing(true);
      return;
    }
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<unknown>(
      'POST',
      `catalog/admin/products/${productId}/images/${tile.imageId}/take-down`,
      { reasonCode: reason },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      setReason('');
      onDone(tile.imageId);
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(decisionProblemOf(result.failure));
  }

  const formId = 'take-down-form';
  return (
    <Dialog
      open={tile !== null}
      title={t('take-down-title', { name })}
      onClose={close}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={close} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} variant="destructive-solid" loading={pending}>
            {t('take-down-confirm')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
        noValidate
      >
        <Banner tone="critical">{t('take-down-warning')}</Banner>
        {problem === null ? null : <Banner tone="critical">{te(problem)}</Banner>}
        <Select
          label={t('reason')}
          placeholder={t('reason-placeholder')}
          value={reason}
          required
          error={missing ? t('reason-missing') : undefined}
          onChange={(event) => {
            setReason(event.target.value);
            setMissing(false);
          }}
          options={TAKEDOWN_REASONS.map((code) => ({
            value: code,
            label: t(`reason-code.${code}`),
          }))}
        />
      </form>
    </Dialog>
  );
}
