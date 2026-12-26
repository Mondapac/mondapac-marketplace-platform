'use client';

import { Banner, Button, Dialog, type SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isKnownStatus } from '../content/popups/popup-types.ts';
import { listText } from '../shared/intl.ts';
import {
  LANDING_PAGES,
  PagePickerField,
  isLandingPage,
} from '../shared/picker/page-picker-field.tsx';
import { PickerField, serverOf, type PickerFieldProps } from '../shared/picker/picker-field.tsx';
import {
  SEARCH_SIZE,
  useRowSource,
  type PageAnswer,
  type PickerCalls,
} from '../shared/picker/picker-lookup.ts';
import { useCampaignCommand, type CampaignProblem } from './campaign-commands.ts';
import {
  CONTENT_KINDS,
  MAX_CONTENT,
  SLIDE_CHOICES_PATH,
  pickIdOf,
  refOfPick,
  type CampaignContentItem,
  type ContentKind,
  type ReadableContent,
  type SlideChoice,
} from './campaign-content.ts';
import type { CampaignDetail } from './types.ts';

type Picks = Readonly<Record<ContentKind, readonly string[]>>;
type FieldProps = Omit<PickerFieldProps, 'kind' | 'source'> & {
  /** The pieces the campaign holds already: named without a search. */
  readonly linked: readonly CampaignContentItem[];
};

/** Notes only what buyers will not see by itself: the state of a piece that is not on its way. */
function useStateNote() {
  const t = useTranslations('content.popups.status');
  return (status: string) =>
    !isKnownStatus(status) || status === 'live' || status === 'scheduled'
      ? {}
      : { note: t(status) };
}

/** What stands in for a piece without a name: why it was not read, or that it is gone. */
function useNamelessLabel(linked: readonly CampaignContentItem[]) {
  const t = useTranslations('campaigns.content');
  return (pick: string) => {
    const state = linked.find((item) => pickIdOf(item) === pick)?.state ?? 'read';
    return state === 'read' ? t('unknown') : t(`unread.${state}`);
  };
}

/**
 * Which landing pages, popups, slides and showcases belong to the campaign. Saved as one set;
 * linking changes nothing about them. A kind the admin may not read stays as it is.
 */
export function CampaignContentDialog({
  campaign,
  readable,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly campaign: CampaignDetail;
  readonly readable: ReadableContent;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onStale: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('campaigns.content');
  const td = useTranslations('campaigns.dialog');
  const command = useCampaignCommand(csrfToken);
  const { items } = campaign.content;
  const linked = (kind: ContentKind) => items.filter((item) => item.kind === kind);
  const [picks, setPicks] = useState<Picks>(() => ({
    PAGE: linked('PAGE').map(pickIdOf),
    POPUP: linked('POPUP').map(pickIdOf),
    SLIDE: linked('SLIDE').map(pickIdOf),
    SHOWCASE: linked('SHOWCASE').map(pickIdOf),
  }));
  // The names of the picks as chosen here: a refused one is always one of them.
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [problem, setProblem] = useState<CampaignProblem | null>(null);
  // The dialog scrolls and its buttons stay over its end, where the problem stands: `nearest` would
  // leave it under them. A layout effect: the message is never drawn out of view first.
  const problemRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (problem !== null) problemRef.current?.scrollIntoView?.({ block: 'center' });
  }, [problem]);
  const stale = problem === 'changed';
  const total = CONTENT_KINDS.reduce((sum, kind) => sum + picks[kind].length, 0);
  const sent = CONTENT_KINDS.flatMap((kind) => picks[kind]);
  const refused = command.refusedContent.flatMap((place) => names.get(sent[place] ?? '') ?? []);

  const close = () => {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  };
  async function save() {
    setProblem(null);
    const answer = await command.run(campaign, {
      kind: 'content',
      content: CONTENT_KINDS.flatMap((kind) => picks[kind].map((pick) => refOfPick(kind, pick))),
    });
    if (answer === null) onDone();
    else if (answer !== 'cancelled' && answer !== 'busy') setProblem(answer);
  }
  const field = (kind: ContentKind): FieldProps => ({
    label: t(`pick.${kind}`),
    ids: picks[kind],
    // The cap is on all kinds together.
    max: MAX_CONTENT - total + picks[kind].length,
    countText: t('chosen', { count: picks[kind].length }),
    ordered: false,
    disabled: command.pending,
    linked: linked(kind),
    onChange: (next, nameOf) => {
      setNames((before) => new Map([...before, ...next.map((id) => [id, nameOf(id)] as const)]));
      setPicks((before) => ({ ...before, [kind]: next }));
      setProblem(null);
    },
  });
  const hidden = CONTENT_KINDS.filter((kind) => !readable[kind]);

  return (
    <Dialog
      open
      size="form"
      title={t('dialog-title', { name: campaign.name })}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{td('reload')}</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={command.pending} onClick={close}>
              {td('cancel')}
            </Button>
            <Button loading={command.pending} onClick={() => void save()}>
              {t('save')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-fg-muted">{t('dialog-help')}</p>
          {campaign.content.byCampaignDates ? (
            <p className="text-fg-muted">{t('dialog-dates')}</p>
          ) : null}
          <p className="font-medium">{t('total', { count: total, max: MAX_CONTENT })}</p>
        </div>
        {readable.PAGE ? <LandingPages {...field('PAGE')} /> : null}
        {readable.POPUP ? <NamedField of="popup" {...field('POPUP')} /> : null}
        {readable.SLIDE ? <Slides {...field('SLIDE')} /> : null}
        {readable.SHOWCASE ? <NamedField of="showcase" {...field('SHOWCASE')} /> : null}
        {hidden.length === 0 ? null : (
          <p className="text-sm text-fg-muted">
            {t('hidden', {
              kinds: listText(
                hidden.map((kind) => t(`pick.${kind}`)),
                locale,
              ),
            })}
          </p>
        )}
        {problem === null ? null : (
          <div ref={problemRef}>
            <Banner tone="critical">
              {problem === 'content-not-usable' && refused.length > 0
                ? t('refused', {
                    count: refused.length,
                    names: listText(
                      refused.map((name) => `“${name}”`),
                      locale,
                    ),
                  })
                : td(`problem.${problem}`)}
            </Banner>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function LandingPages(field: Omit<FieldProps, 'linked'>) {
  return <PagePickerField {...field} reads={LANDING_PAGES} accepts={isLandingPage} />;
}

interface NamedRow {
  readonly id: string;
  readonly internalName: string;
  readonly status: string;
}

/** Popups or showcases: both lists answer a search by the admins' name, and none a lookup by id. */
function NamedField({ of, linked, ...field }: FieldProps & { readonly of: 'popup' | 'showcase' }) {
  const labelOf = useNamelessLabel(linked);
  const tk = useTranslations('picker');
  const noteOf = useStateNote();
  const heldRow = (id: string): NamedRow | null => {
    const content = linked.find((item) => item.id === id)?.content ?? null;
    return content === null ? null : { id, internalName: content.name, status: content.status };
  };
  const reads: PickerCalls<NamedRow> = {
    idOf: (row) => row.id,
    // Only the linked ones can be unknown here, and the campaign's page has read those.
    lookup: (ids) =>
      Promise.resolve({
        ok: true as const,
        status: 200,
        body: { total: null, items: ids.flatMap((id) => heldRow(id) ?? []) },
      }),
    search: (text) => {
      const query = new URLSearchParams({ pageSize: String(SEARCH_SIZE) });
      if (text !== '') query.set('q', text);
      // Each path in full: the relay allowlist's spec reads the literal paths.
      return of === 'popup'
        ? callApi<PageAnswer<NamedRow>>('GET', `storefront/admin/popups?${query.toString()}`)
        : callApi<PageAnswer<NamedRow>>('GET', `storefront/admin/showcases?${query.toString()}`);
    },
  };
  const rows = useRowSource(field.ids, reads);
  const optionOf = (id: string, row = rows.rowOf(id) ?? heldRow(id)): SearchSelectOption =>
    row === null
      ? { value: id, label: labelOf(id) }
      : { value: id, label: row.internalName, ...noteOf(row.status) };
  return (
    <PickerField
      {...field}
      kind={of}
      source={{
        optionOf: (id) => optionOf(id),
        // An archived one cannot join a campaign.
        offered: rows.search.found
          .filter((row) => row.status !== 'archived')
          .map((row) => optionOf(row.id, row)),
        loading: rows.search.kind === 'loading',
        failed:
          rows.search.kind === 'failed'
            ? { text: tk('search-failed'), onRetry: () => rows.onSearch(rows.search.query) }
            : undefined,
        server: serverOf(rows),
      }}
    />
  );
}

/** One slide of a slider, by its words. The sliders are few, so their slides are read whole. */
function Slides({ linked, ...field }: FieldProps) {
  const t = useTranslations('campaigns.content');
  const noteOf = useStateNote();
  const labelOf = useNamelessLabel(linked);
  const [read, setRead] = useState<readonly SlideChoice[] | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void callApi<{ readonly items: readonly SlideChoice[] }>('GET', SLIDE_CHOICES_PATH).then(
      (result) => {
        if (live) setRead(result.ok ? result.body.items : 'failed');
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const offered = (typeof read === 'string' ? [] : read).map(
    ({ sliderId, sliderName, slideId, position, words }): SearchSelectOption => ({
      value: pickIdOf({ id: sliderId, slideId }),
      label: words ?? t('slide-no-words'),
      description: t('slide-place', { slider: sliderName, position }),
    }),
  );
  const optionOf = (pick: string): SearchSelectOption => {
    const content = linked.find((item) => pickIdOf(item) === pick)?.content ?? null;
    const note = content === null ? {} : noteOf(content.status);
    const choice = offered.find((option) => option.value === pick);
    if (choice !== undefined) return { ...choice, ...note };
    return content === null
      ? { value: pick, label: labelOf(pick) }
      : {
          value: pick,
          label: content.detail ?? t('slide-no-words'),
          description: t('slide-line', { slider: content.name }),
          ...note,
        };
  };
  return (
    <PickerField
      {...field}
      kind="slide"
      source={{
        optionOf,
        offered,
        loading: read === 'loading',
        failed:
          read === 'failed'
            ? {
                text: t('slides-failed'),
                onRetry: () => {
                  setRead('loading');
                  setAttempt((n) => n + 1);
                },
              }
            : undefined,
      }}
    />
  );
}
