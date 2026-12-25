import { parsePlainText } from '@mondapac/shared-kernel';
import type { FieldAnswer } from './registry';

// The registered contacts of an issuer (certification design 3.2 rule 7; data design 3.7): the only
// addresses a reviewer may use to confirm a certificate with its issuer. Values are normalised, so
// the same contact is one contact however it was typed, and are plain ASCII: a look-alike letter
// shows as `xn--`.

export const ISSUER_CONTACT_KINDS = ['email-domain', 'phone', 'web-page'] as const;
export type IssuerContactKind = (typeof ISSUER_CONTACT_KINDS)[number];

/** The column's length (data design 3.7). */
export const MAX_ISSUER_CONTACT_LENGTH = 255;
/** Contacts of one issuer in use at a time. */
export const MAX_ISSUER_CONTACTS = 20;

const DOMAIN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const PHONE = /^\+?[0-9]{6,15}$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Mail services where anyone opens a mailbox, so an address there proves nothing about the issuer:
 * the brands under any country ending (yahoo.com, yahoo.com.au, hotmail.co.uk), and single domains,
 * the large internet providers of a Market included. Data, the same in every Market. No list is
 * complete: the form states the rule beside the field.
 */
const SHARED_MAIL_BRAND =
  /^(?:aol|gmail|gmx|googlemail|hotmail|icloud|live|msn|outlook|protonmail|rocketmail|yahoo|yandex|ymail)\.(?:(?:com|co|net)(?:\.[a-z]{2})?|[a-z]{2})$/;
const SHARED_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  '163.com',
  'bigpond.com',
  'bigpond.com.au',
  'bigpond.net.au',
  'dodo.com.au',
  'fastmail.com',
  'iinet.net.au',
  'internode.on.net',
  'iprimus.com.au',
  'mac.com',
  'mail.com',
  'mail.ru',
  'me.com',
  'optusnet.com.au',
  'ozemail.com.au',
  'pm.me',
  'proton.me',
  'qq.com',
  'tpg.com.au',
  'westnet.com.au',
  'zoho.com',
]);
/** The ending of a country's domains, not a domain of anyone: com.au, co.uk, org.nz. */
const COUNTRY_ENDING = /^(?:ac|asn|co|com|edu|gov|id|net|org)\.[a-z]{2}$/;

export const isIssuerContactKind = (value: unknown): value is IssuerContactKind =>
  (ISSUER_CONTACT_KINDS as readonly unknown[]).includes(value);

function emailDomain(text: string): FieldAnswer<string> {
  const domain = text.replace(/^@/, '').toLowerCase();
  if (!DOMAIN.test(domain) || COUNTRY_ENDING.test(domain)) return { ok: false, code: 'format' };
  if (SHARED_MAIL_BRAND.test(domain) || SHARED_MAIL_DOMAINS.has(domain))
    return { ok: false, code: 'shared-domain' };
  return { ok: true, value: domain };
}

function phone(text: string): FieldAnswer<string> {
  // "+61 (0)7 ..." is not a number anyone can dial as written.
  if (/\(0\)/.test(text)) return { ok: false, code: 'format' };
  const digits = text.replace(/[\s().-]/g, '');
  return PHONE.test(digits) ? { ok: true, value: digits } : { ok: false, code: 'format' };
}

function webPage(text: string): FieldAnswer<string> {
  let url: URL;
  try {
    url = new URL(SCHEME.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, code: 'format' };
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') {
    return { ok: false, code: 'format' };
  }
  if (!DOMAIN.test(url.hostname)) return { ok: false, code: 'format' };
  url.hash = '';
  return url.href.length > MAX_ISSUER_CONTACT_LENGTH
    ? { ok: false, code: 'too-long' }
    : { ok: true, value: url.href };
}

/** A contact value of `kind` as it is stored, or the code of what is wrong with it. */
export function issuerContactValueIn(kind: IssuerContactKind, value: unknown): FieldAnswer<string> {
  if (value === undefined || value === null) return { ok: false, code: 'required' };
  if (typeof value !== 'string') return { ok: false, code: 'type' };
  const text = value.trim();
  if (text.length === 0) return { ok: false, code: 'required' };
  if (text.length > MAX_ISSUER_CONTACT_LENGTH) return { ok: false, code: 'too-long' };
  // The URL parser drops line breaks silently, so they are refused before it.
  if (!parsePlainText(text).ok || /[\p{Cc}<>\\]/u.test(text)) {
    return { ok: false, code: 'invalid-character' };
  }
  if (kind === 'email-domain') return emailDomain(text);
  return kind === 'phone' ? phone(text) : webPage(text);
}
