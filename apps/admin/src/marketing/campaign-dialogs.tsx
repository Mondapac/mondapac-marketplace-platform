'use client';

import { Banner, Button, ConfirmAction, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { PROMOTIONS_LIST_PATH, type PromotionRow } from '../promotions/types.ts';
import { partsText } from '../shared/intl.ts';
import { PickerField, serverOf } from '../shared/picker/picker-field.tsx';
import {
  SEARCH_SIZE,
  useRowSource,
  type PageAnswer,
  type PickerCalls,
} from '../shared/picker/picker-lookup.ts';
import { useCampaignCommand, type CampaignProblem } from './campaign-commands.ts';
import type { Campaign, CampaignPart } from './types.ts';

export type CampaignStep = 'schedule' | 'unschedule' | 'end' | 'delete';
export type CampaignTarget = Pick<Campaign, 'id' | 'name' | 'version' | 'budgetMinor'>;

/**
 * Schedule, Back to draft, End now or Delete of one campaign, after saying what happens to it and
 * to its promotions. A refusal stays in the dialog; when the campaign changed meanwhile it is read
 * again once the dialog closes.
 */
export function CampaignConfirmDialog({
  step,
  campaign,
  notReady = 0,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly step: CampaignStep;
  readonly campaign: CampaignTarget;
  /** Parts that are not ready, where the caller knows: they do not stop the campaign. */
  readonly notReady?: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('campaigns.dialog');
  const command = useCampaignCommand(csrfToken);
  const [problem, setProblem] = useState<CampaignProblem | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const stale = problem === 'changed';

  const close = () => {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  };
  async function confirm() {
    const answer = await command.run(campaign, { kind: step });
    if (answer === null) onDone();
    else if (answer !== 'cancelled' && answer !== 'busy') setProblem(answer);
  }
  const title = t(`${step}.title`, { name: campaign.name });

  if (step === 'delete' || step === 'end') {
    return (
      <ConfirmAction
        open
        level={2}
        title={title}
        body={<p>{t(`${step}.body`)}</p>}
        rowName={campaign.name}
        confirmLabel={t(`${step}.action`)}
        cancelLabel={t(stale ? 'close' : 'cancel')}
        pending={command.pending}
        confirmDisabled={stale}
        error={problem === null ? null : t(`problem.${problem}`)}
        onConfirm={() => void confirm()}
        onCancel={close}
      />
    );
  }
  return (
    <Dialog
      open
      initialFocus={cancel}
      title={title}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('reload')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={command.pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button loading={command.pending} onClick={() => void confirm()}>
              {t(`${step}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t(`${step}.body`)}</p>
        {step === 'schedule' ? (
          <p className="text-sm text-fg-muted">
            {t(campaign.budgetMinor === null ? 'schedule.no-limit' : 'schedule.code')}
          </p>
        ) : null}
        {step === 'schedule' && notReady > 0 ? (
          <Banner tone="attention">{t('schedule.not-ready', { count: notReady })}</Banner>
        ) : null}
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}

/** The most promotions of one campaign (the API's cap). */
const MAX_PROMOTIONS = 50;

type Picked = Pick<PromotionRow, 'id' | 'name' | 'code' | 'type' | 'status'>;

/**
 * Which of the platform's promotions belong to the campaign. Saved as a set; linking one never
 * starts, stops or changes it. Those the campaign has already are named without a search.
 */
export function CampaignPromotionsDialog({
  campaign,
  parts,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly campaign: CampaignTarget;
  readonly parts: readonly CampaignPart[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('campaigns.dialog');
  const locale = useLocale();
  const tp = useTranslations('promotions');
  const tk = useTranslations('picker');
  const command = useCampaignCommand(csrfToken);
  const [ids, setIds] = useState<readonly string[]>(() => parts.map((part) => part.promotionId));
  const [problem, setProblem] = useState<CampaignProblem | null>(null);
  const stale = problem === 'changed';

  const reads: PickerCalls<Picked> = {
    idOf: (row) => row.id,
    // Only the linked ones can be unknown here, and the campaign's page has read those.
    lookup: (wanted) =>
      Promise.resolve({
        ok: true as const,
        status: 200,
        body: {
          total: null,
          items: wanted.flatMap((id) => linked(id) ?? []),
        },
      }),
    search: (text) => {
      const query = new URLSearchParams({ owner: 'PLATFORM', pageSize: String(SEARCH_SIZE) });
      if (text !== '') query.set('q', text);
      return callApi<PageAnswer<Picked>>('GET', `${PROMOTIONS_LIST_PATH}?${query.toString()}`);
    },
  };
  const rows = useRowSource(ids, reads);
  /** Named at once from the campaign's page; the lookup answers a moment later. */
  const linked = (id: string): Picked | null => {
    const offer = parts.find((part) => part.promotionId === id)?.offer ?? null;
    return offer === null ? null : { id, ...offer };
  };
  const optionOf = (id: string, row = rows.rowOf(id) ?? linked(id)) => ({
    value: id,
    label: row?.name ?? t('promotions.unknown'),
    ...(row === null
      ? {}
      : {
          description:
            row.code === null
              ? tp(`type.${row.type}`)
              : partsText([tp(`type.${row.type}`), row.code], locale),
          // A note is a warning: only a promotion that will not run by itself gets one.
          ...(row.status === 'ACTIVE' || row.status === 'SCHEDULED'
            ? {}
            : { note: tp(`status.${row.status}`) }),
        }),
  });

  const close = () => {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  };
  async function save() {
    setProblem(null);
    const answer = await command.run(campaign, { kind: 'promotions', promotionIds: ids });
    if (answer === null) onDone();
    else if (answer !== 'cancelled' && answer !== 'busy') setProblem(answer);
  }

  return (
    <Dialog
      open
      size="form"
      title={t('promotions.title', { name: campaign.name })}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('reload')}</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={command.pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button loading={command.pending} onClick={() => void save()}>
              {t('promotions.action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <PickerField
          kind="promotion"
          label={t('promotions.label')}
          help={t('promotions.help')}
          ids={ids}
          max={MAX_PROMOTIONS}
          ordered={false}
          disabled={command.pending}
          onChange={(next) => {
            setIds(next);
            setProblem(null);
          }}
          source={{
            optionOf: (id) => optionOf(id),
            offered: rows.search.found.map((row) => optionOf(row.id, row)),
            loading: rows.search.kind === 'loading',
            failed:
              rows.search.kind === 'failed'
                ? { text: tk('search-failed'), onRetry: () => rows.onSearch(rows.search.query) }
                : undefined,
            server: serverOf(rows),
          }}
        />
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}
