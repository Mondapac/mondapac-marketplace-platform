'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { formatDate } from '../format/date.ts';
import { formatInstantDay } from '../format/instant.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { AccountSource, OrderPartStatus, OrderStatus } from '../storefront/types.ts';
import { AccountProvider, useAccount } from './account-state.tsx';
import { AuthForms } from './auth-forms.tsx';
import { SocialOutcomeNotice } from './social-outcome.tsx';

/**
 * The signed-in account pages: signed out, the log-in page shows in their place (any account
 * address); signed in, the pages share the account state. Live, the session is the API's; sample mode keeps a sample session.
 */
export function AccountArea({
  source,
  children,
}: {
  readonly source: AccountSource;
  readonly children: ReactNode;
}) {
  const { customer, setCustomer, sessionReady, signIn, finishCodeSignIn } = useStore();
  // An invite link's Create account button opens the form on Create account.
  const startMode = useSearchParams().get('create') === '1' ? 'new' : 'login';
  // Live: the signed-in customer is the API's; the sample orders, lists and emails stay as they are.
  const effective = useMemo(
    () => (source.live && customer ? { ...source, customer, mobile: '' } : source),
    [source, customer],
  );
  // The session ended on an open page: what had the focus is gone, so the log-in's heading takes it.
  const login = useRef<HTMLElement>(null);
  const wasSignedIn = useRef(false);
  const isSignedIn = customer !== null;
  useLayoutEffect(() => {
    const hasEnded = wasSignedIn.current && !isSignedIn;
    wasSignedIn.current = isSignedIn;
    if (hasEnded && document.activeElement === document.body) {
      login.current?.querySelector('h1')?.focus();
    }
  }, [isSignedIn]);
  // The session is still being read: show neither the log-in page nor the account.
  if (!sessionReady) return null;
  if (!customer)
    return (
      <div className="ac">
        <section className="ac-card ac-auth" ref={login}>
          {source.live ? <SocialOutcomeNotice signedIn={false} /> : null}
          <AuthForms
            heading={(title) => (
              <h1 className="ac-ah" tabIndex={-1}>
                {title}
              </h1>
            )}
            startMode={startMode}
            {...(source.live ? { signIn, finishCodeSignIn } : {})}
            onSignedIn={() => {
              if (!source.live) setCustomer(source.customer);
            }}
          />
        </section>
      </div>
    );
  return (
    <AccountProvider source={effective}>
      {/* The way back from Google: what happened, or "Connect Google" after a link-required. */}
      {source.live ? <SocialOutcomeNotice signedIn /> : null}
      {children}
    </AccountProvider>
  );
}

/** Where the phone and tablet back link of an account page goes; the overview has none. */
export function backTarget(path: string): AccountBack | null {
  // An order's page has its own back link to Orders.
  if (/^\/account\/orders\/[^/]+/.test(path)) return null;
  if (path.startsWith('/account/rewards/')) return { href: '/account/rewards', key: 'rewards' };
  if (
    /^\/account\/(orders|addresses|lists|stores|settings|reviews|credit|club|rewards|invite)(\/|$)/.test(
      path,
    )
  )
    return { href: '/account', key: 'account' };
  return null;
}

export interface AccountBack {
  readonly href: string;
  readonly key: 'account' | 'settings' | 'rewards';
}

/**
 * An account page: its h1 and a single column of cards, full width of the content area. Below
 * 900px a back link sits above the h1 (CSS hides it at 900px and wider): `back` overrides the
 * target taken from the address, null leaves it out.
 */
export function AccountFrame({
  title,
  back,
  children,
}: {
  /** The page's h1; null when a part of the page carries the h1 itself (the account home's name). */
  readonly title: string | null;
  readonly back?: AccountBack | null;
  readonly children: ReactNode;
}) {
  const t = useTranslations('account.back');
  const path = usePathname();
  const target = back === undefined ? backTarget(path) : back;
  return (
    <div className="ac">
      {target ? (
        <Link className="ac-back" href={target.href} aria-label={t('aria', { to: t(target.key) })}>
          <Icon name="chevl" />
          {t(target.key)}
        </Link>
      ) : null}
      {title === null ? null : <h1>{title}</h1>}
      <div className="ac-main">{children}</div>
    </div>
  );
}

const ORDER_TONE: Record<OrderStatus, string> = {
  'in-progress': 'go',
  delivered: 'ok',
  cancelled: 'no',
};
const PART_TONE: Record<OrderPartStatus, string> = {
  waiting: 'wait',
  paid: 'wait',
  'awaiting-acceptance': 'wait',
  preparing: 'go',
  confirmed: 'go',
  'out-for-delivery': 'go',
  delivered: 'ok',
  cancelled: 'no',
  rejected: 'no',
  expired: 'no',
};

/** `pickup`: every part is collected from the seller, so a finished order says Collected, not Delivered (BUG-F17). */
export function OrderBadge({
  status,
  pickup = false,
}: {
  readonly status: OrderStatus;
  readonly pickup?: boolean;
}) {
  const t = useTranslations('account.status');
  return (
    <span className={`ac-badge ${ORDER_TONE[status]}`}>
      {t(pickup && status === 'delivered' ? 'collected' : status)}
    </span>
  );
}

/** `pickup`: the part is collected from the seller, so its last state says Collected. */
export function PartBadge({
  status,
  pickup = false,
}: {
  readonly status: OrderPartStatus;
  readonly pickup?: boolean;
}) {
  const t = useTranslations('account.part-status');
  return (
    <span className={`ac-badge ${PART_TONE[status]}`}>
      {t(pickup && status === 'delivered' ? 'collected' : status)}
    </span>
  );
}

/** A product picture of a list or order line, or its department's illustration. Decorative. */
export function LineThumb({
  imageUrl,
  category,
}: {
  readonly imageUrl?: string | undefined;
  readonly category: string;
}) {
  return (
    <span className="cim" aria-hidden="true">
      {imageUrl ? (
        <img src={imageUrl} alt="" width={64} height={64} loading="lazy" decoding="async" />
      ) : (
        <CategoryArt code={category} />
      )}
    </span>
  );
}

/** Formats an ISO date of the account pages ("19 Oct 2026", or "13 Oct" without the year). */
export function useDay(): (iso: string, withYear?: boolean) => string {
  const locale = useLocale();
  return (iso, withYear = true) =>
    formatDate(iso, locale, {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
    });
}

/**
 * The day of an order time as the buyer reads it: the instant's day in the Market's time zone
 * (BUG-F16: the UTC date said 4 Dec for an order paid on 5 Dec in Brisbane), else the UTC date the
 * order carried (sample orders, or a session that gave no zone).
 */
export function useInstantDay(): (
  instant: string | undefined,
  day: string,
  withYear?: boolean,
) => string {
  const locale = useLocale();
  const { marketTimezone } = useAccount();
  return (instant, day, withYear = true) =>
    instant !== undefined && marketTimezone !== null
      ? formatInstantDay(instant, locale, withYear, marketTimezone)
      : formatDate(day, locale, {
          day: 'numeric',
          month: 'short',
          ...(withYear ? { year: 'numeric' } : {}),
        });
}

/** The "nothing here yet" box of a page. */
export function AccountEmpty({
  icon,
  title,
  children,
}: {
  readonly icon: 'bag' | 'search' | 'pin';
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <section className="ac-empty">
      <Icon name={icon} />
      <h2>{title}</h2>
      {children}
    </section>
  );
}
