'use client';

import { Badge, SaveBar, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { sendSizeWrites } from '../catalog/size-writes.ts';
import { currencySign, formatMinor } from '../price/money.ts';
import { useGuardedCall } from '../step-up/step-up.tsx';
import { CHANGE_SETS_PATH } from './price-list-logic.ts';
import {
  PRICE_PREVIEWS_PATH,
  initialTexts,
  isEdited,
  suggestedText,
  keyOfOutcome,
  previewId,
  previewLines,
  previewRefusalKey,
  stagedCounts,
  suggestionPlans,
  suggestionsOf,
  type ChangeSetViewBody,
  type PreviewAnswer,
  type PreviewOutcome,
  type Suggested,
  type SuggestionTexts,
} from './suggestions-logic.ts';

// The price list's suggestions as unsaved values (seller assistant phase 1, PR 7; design section 5,
// "the assistant fills, the seller saves"). The change set of the read is loaded once; each of its
// price and stock rows becomes a field under its line of the result, holding the list's value
// (✦ Suggested). The seller keeps it, changes it or drops it (✕). Nothing is saved until "Save":
// each kept value then goes through the same pricing and inventory writes as the Offer page, with
// the version the value was read at, so every rule of those writes holds (a big price change waits
// for review, stock never below what is held, a value changed since the list was read is refused
// as stale and never overwritten). Prices shown are previewed by pricing: "Goes live" or "Will be
// reviewed", before anything is sent.

export interface StagedSuggestions {
  /** The set could be read: its rows are fields. False while loading or when it couldn't be. */
  readonly ready: boolean;
  readonly loadFailed: boolean;
  /** The suggestions of one line of the list. */
  readonly ofLine: (line: number) => readonly Suggested[];
  /** The fields of one line; `name` is the product as the row shows it (for the drop buttons). */
  readonly fields: (line: number, name: string) => React.ReactNode;
  /** Values still staged (kept, not saved): the page's banner says so only while there are some. */
  readonly staged: number;
  /** What was saved from the set so far. */
  readonly savedCount: number;
  /** The set's 30 minutes are over: nothing more is staged or sent. */
  readonly expired: boolean;
  /** The save bar, in a form of its own. */
  readonly bar: React.ReactNode;
  /** Ask pricing what the price fields of these lines would do (the page shown). */
  readonly previewLinesOf: (lines: readonly number[]) => void;
  /** Every suggestion dropped (the set was discarded). */
  readonly clear: () => void;
}

export function useStagedSuggestions({
  changeSetId,
  currency,
  csrfToken,
  onDiscard,
}: {
  readonly changeSetId: string | null;
  readonly currency: string;
  readonly csrfToken: string;
  /** Discards the set on the server (the result page's own discard). */
  readonly onDiscard: () => void;
}): StagedSuggestions {
  const t = useTranslations('price-list');
  const tAll = useTranslations();
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [items, setItems] = useState<readonly Suggested[]>([]);
  const [texts, setTexts] = useState<SuggestionTexts>({});
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  /** What each saved suggestion became: the value sent, and whether it waits for review. */
  const [saved, setSaved] = useState<
    Readonly<Record<string, { readonly state: 'saved' | 'held'; readonly value: string }>>
  >({});
  const [previews, setPreviews] = useState<ReadonlyMap<string, PreviewOutcome>>(new Map());
  const [saving, setSaving] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const busy = useRef(false);
  const previewing = useRef(false);
  /** Previews wait until then after "too many requests" (epoch ms). */
  const previewWait = useRef(0);

  useEffect(() => {
    if (changeSetId === null) {
      // Discarded (or none): the lines show the plain comparison again.
      setItems([]);
      setTexts({});
      setReady(false);
      setExpiresAt(null);
      return;
    }
    let live = true;
    void (async () => {
      const answer = await callApi<ChangeSetViewBody>(
        'GET',
        `${CHANGE_SETS_PATH}/${changeSetId}`,
        undefined,
        csrfToken,
      );
      if (!live) return;
      if (!answer.ok || (answer.body as ChangeSetViewBody | null)?.state !== 'live') {
        setLoadFailed(true);
        return;
      }
      const loaded = suggestionsOf(answer.body);
      setItems(loaded);
      setTexts(initialTexts(loaded, currency));
      setExpiresAt(answer.body.expiresAt);
      setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [changeSetId, csrfToken, currency]);

  // The set lives 30 minutes: after that the page stops staging and sending its values.
  useEffect(() => {
    if (expiresAt === null) return;
    const left = Date.parse(expiresAt) - Date.now();
    if (!(left > 0)) {
      setExpired(true);
      return;
    }
    setExpired(false);
    const timer = setTimeout(() => setExpired(true), Math.min(left, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const byLine = useMemo(() => {
    const map = new Map<number, Suggested[]>();
    for (const item of items) {
      if (item.line === null) continue;
      map.set(item.line, [...(map.get(item.line) ?? []), item]);
    }
    return map;
  }, [items]);

  const ofLine = useCallback((line: number) => byLine.get(line) ?? [], [byLine]);

  const previewLinesOf = useCallback(
    (lines: readonly number[]) => {
      if (!ready || expired || previewing.current || Date.now() < previewWait.current) return;
      const shown = lines.flatMap((line) => byLine.get(line) ?? []);
      const asked = previewLines(shown, texts, currency, new Set(previews.keys()));
      if (asked.length === 0) return;
      previewing.current = true;
      void (async () => {
        const answer = await callApi<PreviewAnswer>(
          'POST',
          PRICE_PREVIEWS_PATH,
          { lines: asked },
          csrfToken,
        );
        previewing.current = false;
        // No preview is no badge: the save itself still decides. A throttle is kept to.
        if (!answer.ok) {
          if (answer.failure.code === 'request.throttled') {
            previewWait.current =
              Date.now() + (answer.failure.details?.retryAfterSeconds ?? 60) * 1000;
          }
          return;
        }
        setPreviews((old) => {
          const next = new Map(old);
          for (const line of answer.body.lines) {
            const item = shown.find(
              (one) =>
                one.kind === 'price' &&
                one.offerId === line.offerId &&
                one.variantId === line.variantId,
            );
            const amount = asked.find(
              (one) => one.offerId === line.offerId && one.variantId === line.variantId,
            )?.amount;
            if (item === undefined || amount === undefined) continue;
            next.set(
              previewId(item.key, amount),
              line.outcome === 'refused'
                ? { outcome: 'refused', code: line.code ?? '' }
                : { outcome: line.outcome },
            );
          }
          return next;
        });
      })();
    },
    [byLine, csrfToken, currency, expired, previews, ready, texts],
  );

  const plans = useMemo(() => suggestionPlans(items, texts, currency), [items, texts, currency]);
  const counts = stagedCounts(items, texts, currency);
  const total = counts.suggested + counts.edited;
  const invalidCount = plans.reduce((sum, plan) => sum + plan.invalid.length, 0);

  // Where focus goes after a drop (its Undo) or an Undo (the field back), once it is drawn.
  const [focusNext, setFocusNext] = useState<string | null>(null);
  useEffect(() => {
    if (focusNext === null) return;
    const target = document.querySelector<HTMLElement>(`[data-focus-key="${focusNext}"]`);
    target?.focus();
    setFocusNext(null);
  }, [focusNext, texts]);

  const drop = (key: string) => {
    setFocusNext(`undo|${key}`);
    setTexts((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
    setErrors((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  };

  const clear = useCallback(() => {
    setTexts({});
    setErrors({});
  }, []);

  /** The stale message, noted so the save loop can tell a stale refusal by its code. */
  const stale = (cells: Set<string>): string => {
    const message = t('staged.stale');
    cells.add(message);
    return message;
  };

  async function save() {
    if (busy.current || expired) return;
    const found: Record<string, string> = {};
    for (const plan of plans) {
      for (const key of plan.invalid) {
        found[key] = key.startsWith('price:')
          ? tAll('price.error.invalid')
          : tAll('stock.levels.error.invalid');
      }
    }
    setErrors(found);
    const toSend = plans.filter((plan) => plan.writes.length > 0);
    if (toSend.length === 0) return;
    busy.current = true;
    setSaving(true);
    const done: Record<string, { state: 'saved' | 'held'; value: string }> = {};
    const sentValue = (plan: (typeof plans)[number], key: string): string => {
      const write = plan.writes[plan.keys.indexOf(key)];
      if (write === undefined) return '';
      return write.kind === 'price' ? money(write.amount) : String(write.onHand);
    };
    const settled: string[] = [];
    let count = 0;
    let waitSeconds: number | null = null;
    let stopped = false;
    for (const plan of toSend) {
      // The cells refused as changed since the list was read, by the problem code (not its words).
      const staleCells = new Set<string>();
      const sent = await sendSizeWrites({
        offerId: plan.offerId,
        rows: plan.rows,
        writes: plan.writes,
        currency,
        versions: {},
        csrfToken,
        guarded,
        messages: {
          throttledCell: tAll('catalog.variants-table.throttled-cell'),
          price: (problem) =>
            problem === 'stale' ? stale(staleCells) : tAll(`price.error.${problem}`),
          stock: (problem) =>
            problem === 'stale' ? stale(staleCells) : tAll(`stock.levels.error.${problem}`),
        },
      });
      if (sent.signedOut) {
        window.location.assign('/session-ended');
        return;
      }
      for (const [cell, message] of Object.entries(sent.found)) {
        const key = keyOfOutcome(plan, cell);
        if (key === null) continue;
        found[key] = message;
        // Changed since the list was read: the suggestion can't be saved any more.
        if (staleCells.has(message)) settled.push(key);
      }
      for (const variantId of sent.savedPrices) {
        const key = keyOfOutcome(plan, variantId);
        if (key !== null) {
          // A big change is saved but waits for review before it goes live (rule R4).
          done[key] = {
            state: sent.heldPrices.includes(variantId) ? 'held' : 'saved',
            value: sentValue(plan, key),
          };
          settled.push(key);
        }
      }
      for (const cell of sent.savedStocks) {
        const key = keyOfOutcome(plan, cell);
        if (key !== null) {
          done[key] = { state: 'saved', value: sentValue(plan, key) };
          settled.push(key);
        }
      }
      count += sent.done;
      if (sent.stopped) {
        stopped = true;
        waitSeconds = sent.waitSeconds;
        break;
      }
    }
    setSaved((old) => ({ ...old, ...done }));
    setTexts((old) => {
      const next = { ...old };
      for (const key of settled) delete next[key];
      return next;
    });
    setErrors(found);
    busy.current = false;
    setSaving(false);
    const failed = Object.keys(found).length;
    if (waitSeconds !== null) {
      toast.warning(
        tAll('catalog.variants-table.throttled', {
          done: count,
          minutes: Math.max(1, Math.ceil(waitSeconds / 60)),
        }),
      );
    } else if (count > 0 && failed === 0 && !stopped) {
      toast.success(tAll('catalog.variants-table.saved', { count }));
    } else if (stopped) {
      toast.info(tAll('catalog.variants-table.cancelled'));
    } else if (count > 0)
      toast.info(tAll('catalog.variants-table.partial', { done: count, failed }));
  }

  const money = (minor: string) => formatMinor(minor, currency, locale);

  const undo = (item: Suggested) => {
    setFocusNext(`field|${item.key}`);
    setTexts((old) => ({ ...old, [item.key]: suggestedText(item, currency) }));
  };

  const fields = (line: number, name: string) => {
    const own = byLine.get(line) ?? [];
    if (own.length === 0) return null;
    return (
      <ul className="flex flex-col gap-2">
        {own.map((item) => {
          const text = texts[item.key];
          const state = saved[item.key];
          const before =
            item.before === null
              ? t('staged.none')
              : item.kind === 'price'
                ? money(item.before)
                : item.before;
          const label =
            item.kind === 'price'
              ? t('staged.price-label', { line })
              : t('staged.stock-label', { line });
          if (text === undefined) {
            return (
              <li key={item.key} className="text-sm">
                {state !== undefined && (
                  <Badge tone={state.state === 'held' ? 'attention' : 'success'}>
                    {t(`staged.${state.state}-${item.kind}`, { value: state.value })}
                  </Badge>
                )}
                {state === undefined && errors[item.key] === undefined && (
                  <span className="text-fg-muted">
                    {t(`staged.dropped-${item.kind}`)}
                    {!expired && (
                      <>
                        {' '}
                        <button
                          type="button"
                          data-focus-key={`undo|${item.key}`}
                          className="min-h-11 px-1 text-fg underline"
                          aria-label={t(`staged.undo-${item.kind}`, { name })}
                          onClick={() => undo(item)}
                        >
                          {t('staged.undo')}
                        </button>
                      </>
                    )}
                  </span>
                )}
                {errors[item.key] !== undefined && (
                  <span role="alert" className="text-critical-fg">
                    {errors[item.key]}
                  </span>
                )}
              </li>
            );
          }
          const edited = isEdited(item, text, currency);
          const amount =
            item.kind === 'price'
              ? (plans
                  .find((plan) => plan.offerId === item.offerId)
                  ?.writes.find(
                    (write) => write.kind === 'price' && write.variantId === item.variantId,
                  ) ?? null)
              : null;
          const preview =
            amount?.kind === 'price' ? previews.get(previewId(item.key, amount.amount)) : undefined;
          return (
            <li
              key={item.key}
              className={`flex flex-col gap-1 border-s-2 ps-2 ${edited ? 'border-neutral-fg' : 'border-kpi-violet-bg'}`}
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                <span>
                  {item.kind === 'price'
                    ? t('staged.price-now', { now: before })
                    : t('staged.stock-now', { now: before })}
                </span>
                {edited ? (
                  <Badge tone="neutral">{t('staged.edited')}</Badge>
                ) : (
                  <span className="rounded-full bg-kpi-violet-bg px-2 py-0.5 text-kpi-violet-fg">
                    {t('staged.suggested')}
                  </span>
                )}
              </div>
              <div className="flex items-start gap-2">
                <div className="w-40">
                  <TextField
                    name={item.key}
                    label={item.kind === 'price' ? t('staged.price') : t('staged.stock')}
                    aria-label={label}
                    data-focus-key={`field|${item.key}`}
                    disabled={expired}
                    {...(item.kind === 'price'
                      ? { prefix: currencySign(currency, locale), framedPrefix: true }
                      : {})}
                    inputMode={item.kind === 'price' ? 'decimal' : 'numeric'}
                    value={text}
                    error={errors[item.key]}
                    onChange={(event) => {
                      const value = event.target.value;
                      setTexts((old) => ({ ...old, [item.key]: value }));
                    }}
                  />
                </div>
                {!expired && (
                  <button
                    type="button"
                    className="mt-7 min-h-11 min-w-11 rounded text-fg-muted hover:text-fg"
                    title={t(`staged.drop-${item.kind}`, { name })}
                    aria-label={t(`staged.drop-${item.kind}`, { name })}
                    onClick={() => drop(item.key)}
                  >
                    ✕
                  </button>
                )}
              </div>
              {preview !== undefined && (
                <div className="self-start">
                  <PreviewBadge preview={preview} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const summary = [
    counts.suggested > 0 ? t('staged.summary-suggested', { count: counts.suggested }) : null,
    counts.edited > 0 ? t('staged.summary-edited', { count: counts.edited }) : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');

  const bar =
    ready && !expired ? (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <SaveBar
          count={total}
          summary={summary}
          errorCount={invalidCount}
          errorsSummary={tAll('settings.bar.errors', { count: invalidCount })}
          saving={saving}
          labels={{
            region: t('staged.region'),
            discard: t('staged.discard'),
            save: t('staged.save', { count: total }),
            saving: t('staged.saving'),
          }}
          onDiscard={() => {
            clear();
            onDiscard();
          }}
          aboveBottomBar
        />
      </form>
    ) : null;

  return {
    ready,
    loadFailed,
    ofLine,
    fields,
    bar,
    previewLinesOf,
    clear,
    staged: total,
    savedCount: Object.keys(saved).length,
    expired,
  };
}

function PreviewBadge({ preview }: { readonly preview: PreviewOutcome }) {
  const t = useTranslations('price-list.staged.preview');
  if (preview.outcome === 'accepted') return <Badge tone="success">{t('accepted')}</Badge>;
  if (preview.outcome === 'held') return <Badge tone="attention">{t('held')}</Badge>;
  if (preview.outcome === 'unchanged') return <Badge tone="neutral">{t('unchanged')}</Badge>;
  const code = 'code' in preview ? preview.code : '';
  return <Badge tone="critical">{t(`refused.${previewRefusalKey(code)}`)}</Badge>;
}
