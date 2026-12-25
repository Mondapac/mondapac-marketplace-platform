'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Club, ClubBenefit, ClubPlan } from './club-api.ts';
import { useClubWords, type ClubMeasure } from './use-club-words.ts';

/** The name of a level on its own colour. */
export function ClubBadge({
  tone,
  children,
}: {
  readonly tone: ClubPlan['tone'];
  readonly children: ReactNode;
}) {
  return <span className={`club-badge ${tone}`}>{children}</span>;
}

/** The way to the next level, or to keeping this one. */
export function ClubBar({
  measure,
  plain = false,
}: {
  readonly measure: ClubMeasure;
  /** The bar alone, without the amounts below it. */
  readonly plain?: boolean;
}) {
  const t = useTranslations('account.club');
  const { mark } = measure;
  return (
    <div className="club-way">
      <div
        className="club-bar"
        role="progressbar"
        aria-label={t('progress')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(measure.percent)}
        aria-valuetext={measure.text}
      >
        <i style={{ inlineSize: `${measure.percent}%` }} />
        {mark === null ? null : <b style={{ insetInlineStart: `${mark.percent}%` }} />}
      </div>
      {plain ? null : (
        <div className="club-scale" aria-hidden="true">
          {/* The room left goes to both sides of the mark's label as the mark divides the bar. */}
          <span style={{ flexGrow: mark?.percent ?? 1 }}>{measure.start}</span>
          {mark === null ? null : <span>{mark.label}</span>}
          <span style={{ flexGrow: mark === null ? 0 : 100 - mark.percent }}>{measure.end}</span>
        </div>
      )}
    </div>
  );
}

/** What the level gives, one line each: what it is, how much, and its limit. */
export function ClubBenefits({ benefits }: { readonly benefits: readonly ClubBenefit[] }) {
  const { benefitOf } = useClubWords();
  return (
    <dl className="club-benefits">
      {benefits.map((benefit) => {
        const { label, value, note } = benefitOf(benefit, benefits);
        return (
          <div key={benefit.key}>
            <dt>{label}</dt>
            <dd>
              <b>{value}</b>
              {note === null ? null : <small>{note}</small>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * The club card (membership plan v5.2 section 9): the level, what is missing for the next one or to
 * keep this one, the bar and until when it is kept. It needs no account page around it, so the plan
 * pages draw it too (./my-membership.tsx). `ordered`: the buyer has ordered before, or it is not known.
 */
export function ClubCard({
  club,
  ordered,
  title,
  intro,
  focus = false,
  children,
}: {
  readonly club: Club;
  readonly ordered: boolean;
  /** The heading, where the club's name already heads the page. */
  readonly title?: ReactNode;
  /** A line of an admin's own under the heading. */
  readonly intro?: string | undefined;
  /** Take the focus when it appears: it took the place of a button the buyer used. */
  readonly focus?: boolean;
  readonly children?: ReactNode;
}) {
  const t = useTranslations('account.club');
  const { wordsOf } = useClubWords();
  const words = wordsOf(club, ordered);
  const id = useId();
  const card = useRef<HTMLElement>(null);
  // In the same commit that takes the button away: a passive effect runs in a later task, so for a
  // moment the focus would be on the page itself.
  useLayoutEffect(() => {
    if (focus) card.current?.focus();
  }, [focus]);
  return (
    <section className="ac-card club-card" aria-labelledby={id} ref={card} tabIndex={-1}>
      <div className="club-head">
        <h2 id={id}>{title ?? t('name')}</h2>
        <ClubBadge tone={club.plan.tone}>
          <span className="sr-only">{t('your-level')} </span>
          {words.plan}
        </ClubBadge>
      </div>
      {intro === undefined ? null : (
        <p className="club-note">
          <bdi>{intro}</bdi>
        </p>
      )}
      <p className="club-say">
        <b>{words.headline}</b>
        {words.rest === null ? null : <span>{words.rest}</span>}
      </p>
      {words.measure === null ? null : <ClubBar measure={words.measure} />}
      {words.notes.length === 0 ? null : <p className="club-note">{words.notes.join(' ')}</p>}
      {children}
    </section>
  );
}

/** The level could not be read: said plainly, never drawn as a level. */
export function ClubUnknown({
  title,
  retry,
  retrying,
}: {
  readonly title?: ReactNode;
  readonly retry: () => void;
  readonly retrying: boolean;
}) {
  const t = useTranslations('account.club');
  const id = useId();
  return (
    <section className="ac-card club-card" aria-labelledby={id}>
      <h2 id={id}>{title ?? t('name')}</h2>
      <p className="club-note" role="status">
        {t(retrying ? 'checking' : 'unknown')}
      </p>
      <button
        type="button"
        className="btn ghost small"
        aria-disabled={retrying}
        onClick={retrying ? undefined : retry}
      >
        {t('retry')}
      </button>
    </section>
  );
}

/** The link from a short card to the club page. */
export function ClubMore() {
  const t = useTranslations('account.club');
  return (
    <Link className="btn ghost small" href="/account/club">
      {t('see-benefits')}
    </Link>
  );
}
