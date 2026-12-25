'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { sealArt } from '../certification/certification-seal.tsx';
import { deliverToLabel } from '../delivery/deliver-to.ts';
import { abnShown } from '../storefront/footer-details.ts';
import {
  BUILT_IN_FOOTER,
  type FooterPage,
  type FooterPaymentMark,
  type FooterTrustIcon,
} from '../storefront/footer-page.ts';
import type { SiteLogo } from '../storefront/site-logo.ts';
import type { FooterDetails, FooterNetwork } from '../storefront/types.ts';
import { Icon } from '../icons/icon.tsx';
import type { IconName } from '../icons/icon-paths.tsx';
import { Logo } from './logo.tsx';
import { useStore } from './store-context.tsx';
import { from } from './breakpoints.ts';

/** The trust bar icons the document may name; the seal is the certificate artwork. */
const TRUST_ICONS: Readonly<Record<FooterTrustIcon, IconName | 'seal'>> = {
  seal: 'seal',
  truck: 'truck',
  receipt: 'receipt',
  lock: 'lock',
  support: 'chat',
  returns: 'repeat',
  local: 'store',
  leaf: 'leaf',
};

/** The phone shows only the first sentence of the about text. */
export function firstSentence(text: string): string {
  const end = text.search(/[.!?؟…](\s|$)/u);
  return end === -1 ? text : text.slice(0, end + 1);
}

/** Desktop shows every column open; phones fold them. */
/** Isolates the company name, so a Persian or Arabic legal name never turns the line around. */
const ISOLATE = { company: (chunks: ReactNode) => <bdi>{chunks}</bdi> };

function useDesktop(): boolean {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(from('desktop'));
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return desktop;
}

function Column({
  title,
  desktop,
  children,
}: {
  title: string;
  desktop: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="fcol"
      open={desktop || open}
      onToggle={(event) => {
        if (!desktop) setOpen(event.currentTarget.open);
      }}
    >
      <summary tabIndex={desktop ? -1 : undefined}>
        {title}
        <Icon name="chevd" />
      </summary>
      <ul>{children}</ul>
    </details>
  );
}

export function Footer({
  area,
  details = { social: [], abn: null },
  logo,
  page = BUILT_IN_FOOTER,
  supportEmail = null,
}: {
  /** The areas open for delivery; null when their names are not known. */
  readonly area: string | null;
  /** The admin's site logo; absent shows the built-in icon and store name. */
  readonly logo?: SiteLogo | undefined;
  /** The social links, ABN and legal name from the admin's settings. */
  readonly details?: FooterDetails;
  /** The published footer (CMS › Footer); absent draws the built-in one. */
  readonly page?: FooterPage;
  /** The Support contact email; null keeps the built-in address. */
  readonly supportEmail?: string | null;
}) {
  const t = useTranslations('footer');
  const store = useTranslations('store');
  const name = store('name');
  // The company line names the legal entity from Business details; the store title until it is set.
  const company = details.legalName ?? store('title');
  const desktop = useDesktop();
  const { deliverTo, deliverGuess, setDeliverOpen } = useStore();
  const shown = deliverTo ? deliverToLabel(deliverTo) : area;
  const email = supportEmail ?? t('email');
  const year = new Date().getFullYear();
  const brief = firstSentence(page.about.text);
  return (
    <footer className="foot">
      {page.trustBar.shown ? (
        <div className="fband">
          <ul className="ftrust">
            {page.trustBar.items.map((item) => {
              const icon = TRUST_ICONS[item.icon];
              return (
                <li key={item.id}>
                  {icon === 'seal' ? (
                    <span className="fi sealbox">{sealArt('seal')}</span>
                  ) : (
                    <span className="fi">
                      <Icon name={icon} />
                    </span>
                  )}
                  <b>
                    <span className="tl">{item.title}</span>
                    {item.shortTitle === item.title ? null : (
                      <span className="ts">{item.shortTitle}</span>
                    )}
                  </b>
                  <span className="d">{item.text}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="fbody" style={{ '--fcols': page.columns.length } as CSSProperties}>
        <div className="fbrand">
          <Logo name={name} logo={logo} place="footer" />
          <p className="fdesc">
            <span className="fd-full">{page.about.text}</span>
            {brief === page.about.text ? null : <span className="fd-short">{brief}</span>}
          </p>
          {page.contact.supportEmail || page.contact.deliveringTo ? (
            <div className="fc">
              {page.contact.supportEmail ? (
                <a href={`mailto:${email}`}>
                  <Icon name="mail" />
                  {email}
                </a>
              ) : null}
              {page.contact.deliveringTo ? (
                <div className="fdel">
                  <Icon name="pin" />
                  <span>
                    {!deliverTo && deliverGuess
                      ? t('delivering-near', { area: deliverToLabel(deliverGuess) })
                      : shown === null
                        ? t('delivering-unknown')
                        : t('delivering', { area: shown })}
                  </span>
                  <button type="button" className="fchange" onClick={() => setDeliverOpen(true)}>
                    {t('change')}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          {page.contact.socialLinks && details.social.length > 0 ? (
            <div className="fsoc" role="group" aria-label={t('social')}>
              <SocialLinks links={details.social} />
            </div>
          ) : null}
        </div>
        {page.columns.map((column) => (
          <Column key={column.id} title={column.title} desktop={desktop}>
            {column.links.map((entry) => (
              <li key={entry.id}>
                {entry.external ? (
                  <a href={entry.href} target="_blank" rel="noopener noreferrer">
                    {entry.label}
                  </a>
                ) : (
                  // Not prefetched: the seller sign-in leads to another site, which the page's
                  // security policy does not let a prefetch reach.
                  <Link
                    href={entry.href}
                    prefetch={entry.href.startsWith('/sell/') ? false : undefined}
                  >
                    {entry.label}
                  </Link>
                )}
              </li>
            ))}
          </Column>
        ))}
      </div>
      <div className="fbase">
        <div className="fl">
          <span suppressHydrationWarning>
            {details.abn === null
              ? t.rich('copyright', { year, name: company, ...ISOLATE })
              : t.rich('copyright-abn', {
                  year,
                  name: company,
                  abn: abnShown(details.abn),
                  ...ISOLATE,
                })}
          </span>
          <Link href="/terms">{t('terms')}</Link>
          <Link href="/privacy">{t('privacy')}</Link>
          <Link href="/cookies">{t('cookies')}</Link>
        </div>
        {page.bottomBar.paymentMarks.length === 0 ? null : (
          <PaymentMarks label={t('payments')} marks={page.bottomBar.paymentMarks} />
        )}
        {page.bottomBar.backToTop ? (
          <button
            className="btt"
            type="button"
            aria-label={t('back-to-top')}
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <Icon name="up" />
          </button>
        ) : null}
      </div>
    </footer>
  );
}

const SOCIAL_NAMES: Readonly<Record<FooterNetwork, string>> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  x: 'X',
  linkedin: 'LinkedIn',
  pinterest: 'Pinterest',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
};

/** One network's icon, drawn on a 24 px grid in the current text colour. */
function SocialIcon({ network }: { readonly network: FooterNetwork }) {
  switch (network) {
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="3.5"
            y="3.5"
            width="17"
            height="17"
            rx="5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="17.2" cy="6.8" r="1.2" fill="currentColor" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M13.5 21v-8h2.7l.4-3.2h-3.1V7.8c0-.9.3-1.5 1.6-1.5h1.7V3.4c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.5-4 4.1v2.4H7.7V13h2.7v8z"
          />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M16.6 3c.3 2.3 1.6 3.7 3.9 3.9v3c-1.4.1-2.6-.3-3.9-1.1v5.4c0 6.9-7.5 8.9-10.2 4-1.7-3.1-.1-8 5.5-8.2v3.2c-.4.1-.9.2-1.3.4-1.2.5-1.8 1.7-1.5 2.9.6 2.4 4.7 2.7 4.7-1.2V3z"
          />
        </svg>
      );
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M21.6 7.2a2.5 2.5 0 00-1.7-1.8C18.4 5 12 5 12 5s-6.4 0-7.9.4A2.5 2.5 0 002.4 7.2C2 8.7 2 12 2 12s0 3.3.4 4.8a2.5 2.5 0 001.7 1.8C5.6 19 12 19 12 19s6.4 0 7.9-.4a2.5 2.5 0 001.7-1.8C22 15.3 22 12 22 12s0-3.3-.4-4.8zM10 15V9l5.2 3z"
          />
        </svg>
      );
    case 'x':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M4.5 4.5l15 15M19.5 4.5l-15 15"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'linkedin':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="6.5" cy="6.6" r="1.7" fill="currentColor" />
          <rect x="5" y="9.5" width="3" height="9" fill="currentColor" />
          <path
            fill="currentColor"
            d="M10.5 9.5h2.8v1.3c.5-.9 1.6-1.5 3-1.5 2.6 0 3.2 1.7 3.2 4v5.2h-3v-4.4c0-1.1-.1-2.1-1.4-2.1s-1.6 1-1.6 2.1v4.4h-3z"
          />
        </svg>
      );
    case 'pinterest':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path
            d="M10.4 18.5l1.6-6.6m-.4-3c1.9-.6 3.4.5 3.2 2.3-.2 1.9-1.600 3-2.800 2.800-.9-.1-1.500-.8-1.300-1.800"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 3.5a8.5 8.5 0 00-7.3 12.800L3.500 20.500l4.300-1.100A8.500 8.500 0 1012 3.500z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            fill="currentColor"
            d="M9.200 8.200c.3-.3.700-.2.900.2l.600 1.300c.1.300 0 .5-.2.700l-.4.500c.7 1.300 1.700 2.300 3.100 3l.6-.6c.2-.2.500-.2.700-.1l1.300.7c.4.200.4.600.2.900-.5.800-1.300 1.100-2.200.9-3.100-.8-5.200-2.900-5.800-5.600-.1-.8.100-1.500.6-1.900z"
          />
        </svg>
      );
    case 'telegram':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M20.800 4.300L3.600 11c-.7.300-.7.700-.1.900l4.400 1.400 1.700 5.200c.2.600.4.700.9.400l2.500-2.100 4.400 3.200c.8.400 1.400.2 1.600-.8l2.900-13.800c.3-1.200-.4-1.700-1.100-1.100zM9 13.200l8.300-5.200c.4-.2.700-.1.400.2l-6.800 6.200-.3 3z"
          />
        </svg>
      );
  }
}

/** The networks the admin switched on with a link: new tab, no referrer, no opener. */
function SocialLinks({ links }: { readonly links: FooterDetails['social'] }) {
  return (
    <>
      {links.map(({ network, url }) => (
        <a
          key={network}
          href={url}
          aria-label={SOCIAL_NAMES[network]}
          target="_blank"
          rel="noopener noreferrer"
        >
          <SocialIcon network={network} />
        </a>
      ))}
    </>
  );
}

const SANS = 'Arial, Helvetica, sans-serif';

/** One payment mark drawn on a 54 x 32 grid in the brand's colours (no official artwork is bundled). */
function PaymentMark({ mark }: { readonly mark: FooterPaymentMark }) {
  switch (mark) {
    case 'visa':
      return (
        <svg viewBox="0 0 54 32" role="img" aria-label="Visa">
          <text
            x="27"
            y="22"
            textAnchor="middle"
            fontSize="17"
            fontWeight="900"
            fontStyle="italic"
            fill="#1A1F71"
            fontFamily={SANS}
            letterSpacing="-.5"
          >
            VISA
          </text>
        </svg>
      );
    case 'mastercard':
      return (
        <svg viewBox="0 0 54 32" role="img" aria-label="Mastercard">
          <circle cx="21" cy="14" r="9" fill="#EB001B" />
          <circle cx="33" cy="14" r="9" fill="#F79E1B" />
          <path d="M27 6.6a9 9 0 010 14.8 9 9 0 010-14.8z" fill="#FF5F00" />
        </svg>
      );
    case 'amex':
      return (
        <svg viewBox="0 0 54 32" role="img" aria-label="American Express">
          <rect x="5" y="5" width="44" height="22" rx="3" fill="#2E77BB" />
          <text
            x="27"
            y="20"
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="800"
            fill="#fff"
            fontFamily={SANS}
            letterSpacing=".4"
          >
            AMEX
          </text>
        </svg>
      );
    case 'apple-pay':
      return (
        <svg viewBox="0 0 54 32" role="img" aria-label="Apple Pay">
          <text
            x="27"
            y="20.5"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="#000"
            fontFamily={SANS}
          >
            Apple Pay
          </text>
        </svg>
      );
    case 'google-pay':
      return (
        <svg viewBox="0 0 54 32" role="img" aria-label="Google Pay">
          <text
            x="27"
            y="20.5"
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fontFamily={SANS}
          >
            <tspan fill="#4285F4">G</tspan>
            <tspan fill="#5F6368"> Pay</tspan>
          </text>
        </svg>
      );
  }
}

/** The payment methods the admin chose, the same ones checkout offers. */
function PaymentMarks({
  label,
  marks,
}: {
  readonly label: string;
  readonly marks: readonly FooterPaymentMark[];
}) {
  return (
    <ul className="pay" aria-label={label}>
      {marks.map((mark) => (
        <li className="pm" key={mark}>
          <PaymentMark mark={mark} />
        </li>
      ))}
    </ul>
  );
}
