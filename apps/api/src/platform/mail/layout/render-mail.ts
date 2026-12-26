import {
  EMAIL_CODE_FONT,
  EMAIL_COLOR as C,
  EMAIL_FAMILY,
  EMAIL_FONT,
  EMAIL_LOGO,
  EMAIL_NOTICE,
  MARKETING_TOPIC_LABEL,
  type MarketingTopic,
} from './email-tokens';
import type { MailAction, MailBlock, MailDocument } from './mail-document';

/** What a Market sets for the frame of its mail (market config `mailLayout`). */
export interface MailLayoutSettings {
  /** The Market's default locale: `lang` of the HTML part; an RTL language mirrors it. */
  readonly locale: string;
  /** Send the HTML part (multipart/alternative) as well as the plain text. */
  readonly html: boolean;
  /** Where the logo PNGs are served (`<base>/logo-…@2x.png`); without it no HTML part is sent. */
  readonly assetBaseUrl: string | null;
  /** The footer's "Need help?" address; without it the line is left out. */
  readonly supportEmail: string | null;
  /** The footer's company line (business name, ABN, postal address); left out when absent. */
  readonly companyLine: string | null;
  /**
   * The Market's own origins: only a URL on one of them becomes a button or a link (Hassan, PR
   * 1685); any other URL is shown as plain text, so text in a mail cannot become a phishing button.
   */
  readonly linkOrigins: readonly string[];
  /** Hosts (with their subdomains) a tracking button may point to, beside the Market's own origins. */
  readonly trackingHosts: readonly string[];
}

/** The plain-text frame's rule (standard section 7). */
export const PLAIN_TEXT_RULE = '-'.repeat(44);
/** The footer line of a mail whose text has none (standard section 7 and its samples). */
export const DEFAULT_FOOTER_LINE =
  'This is an automatic message from Mondapac. Replies are not read.';
/** The footer line of a mail that asks the reader to reply, which "Replies are not read" would contradict. */
export const REPLY_FOOTER_LINE = 'This email was sent by Mondapac.';

function footerLineOf(doc: MailDocument): string {
  if (doc.footerLine !== null) return doc.footerLine;
  return /\breply to this email\b/iu.test(doc.body) ? REPLY_FOOTER_LINE : DEFAULT_FOOTER_LINE;
}

const RTL_LANGUAGES = new Set(['ar', 'fa', 'he', 'ur', 'ps', 'ku', 'dv', 'yi']);

/** Section 7: the platform text, unchanged, inside the MONDAPAC frame. */
export function renderPlainText(doc: MailDocument, settings: MailLayoutSettings): string {
  const footer: string[] = [];
  if (doc.marketingFooter !== null) {
    footer.push(...doc.marketingFooter);
  } else {
    footer.push(footerLineOf(doc));
    if (settings.supportEmail !== null) footer.push(`Need help? ${settings.supportEmail}`);
  }
  if (settings.companyLine !== null) footer.push(settings.companyLine);
  return ['MONDAPAC', PLAIN_TEXT_RULE, '', doc.body, '', PLAIN_TEXT_RULE, ...footer, ''].join('\n');
}

/** HTML-escapes text for an element's content or a quoted attribute. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

/** What mail programs read in more than one way: a backslash, a space or a control character. */
const AMBIGUOUS = /[\\\s\p{Cc}]/u;

/**
 * A link target only when it is an http(s) URL on one of the Market's own origins; otherwise null
 * (the label is rendered as text).
 */
function safeHref(url: string, origins: readonly string[]): string | null {
  if (AMBIGUOUS.test(url)) return null;
  try {
    const parsed = new URL(url);
    const web = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    return web && origins.includes(parsed.origin) ? escapeHtml(url) : null;
  } catch {
    return null;
  }
}

/** The link of a tracking button: plain https on a listed delivery company's host, or on an own origin. */
function trackingHref(url: string, settings: MailLayoutSettings): string | null {
  if (AMBIGUOUS.test(url)) return null;
  try {
    const { protocol, username, password, port, hostname, href } = new URL(url);
    const plain = protocol === 'https:' && username === '' && password === '' && port === '';
    const listed = settings.trackingHosts.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    );
    // The address that was checked, never the string it was read from.
    if (plain && listed) return escapeHtml(href);
  } catch {
    return null;
  }
  return safeHref(url, settings.linkOrigins);
}

const EMAIL_ADDRESS = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/u;

function mailtoHref(address: string): string | null {
  return EMAIL_ADDRESS.test(address) ? `mailto:${escapeHtml(address)}` : null;
}

const e = escapeHtml;
const row = (padding: string, inner: string): string =>
  `<tr><td class="px" style="padding:${padding};">\n${inner}</td></tr>\n`;

function paragraphHtml(text: string): string {
  return `<p style="margin:0 0 12px;font-size:16px;line-height:26px;color:${C.text};">${e(text)}</p>`;
}

function blockHtml(block: MailBlock, rtl: boolean): string {
  // The edge where a line ends: the values of a card stand there (section 8, mirrored layout).
  const end = rtl ? 'left' : 'right';
  switch (block.kind) {
    case 'paragraph':
      return row('0 32px', paragraphHtml(block.text));
    case 'facts': {
      const rows = block.rows
        .map(
          (fact) =>
            `<tr><td style="padding:7px 0;font-size:14px;line-height:22px;color:${C.muted};">${e(fact.label)}</td>` +
            `<td align="${end}" style="padding:7px 0;font-size:14px;line-height:22px;color:${C.text};font-weight:700;">${e(fact.value)}</td></tr>`,
        )
        .join('');
      return row(
        '12px 32px 4px',
        `<table role="presentation" width="100%" style="border:1px solid ${C.border};border-radius:12px;"><tr><td style="padding:8px 18px;">\n` +
          `<table role="presentation" width="100%">${rows}</table></td></tr></table>`,
      );
    }
    case 'items': {
      const rows = block.items
        .map(
          (item) =>
            `<tr><td style="padding:10px 0;border-top:1px solid ${C.border};font-size:15px;line-height:22px;color:${C.text};">${e(item.name)}</td>` +
            `<td align="${end}" style="padding:10px 0;border-top:1px solid ${C.border};font-size:15px;line-height:22px;color:${C.navy};font-weight:700;white-space:nowrap;">${item.quantity === undefined ? '' : `&times; ${e(item.quantity)}`}</td></tr>`,
        )
        .join('');
      return row(
        '12px 32px 4px',
        `<table role="presentation" width="100%" style="background:${C.subtle};border-radius:12px;"><tr><td style="padding:14px 18px 6px;">\n` +
          `<p style="margin:0 0 6px;font-size:12px;line-height:18px;font-weight:700;color:${C.muted};text-transform:uppercase;letter-spacing:1px;">${e(block.label ?? 'Items')}</p>\n` +
          `<table role="presentation" width="100%">${rows}</table></td></tr></table>`,
      );
    }
    case 'amount': {
      const notes =
        block.notes.length === 0
          ? ''
          : `<p style="margin:6px 0 0;font-size:13px;line-height:20px;color:${C.text2};">${e(block.notes.join(' '))}</p>`;
      return row(
        '12px 32px 4px',
        `<table role="presentation" width="100%" style="background:${C.successTint};border-radius:12px;"><tr><td style="padding:16px 18px;">\n` +
          `<p style="margin:0;font-size:13px;line-height:20px;color:${C.success};font-weight:700;">${e(block.label)}</p>\n` +
          `<p style="margin:2px 0 0;font-size:30px;line-height:38px;font-weight:800;color:${C.text};">${e(block.amount)}</p>${notes}</td></tr></table>`,
      );
    }
    case 'code':
      return row(
        '12px 32px 4px',
        `<table role="presentation" width="100%" style="background:${C.navyTint};border-radius:12px;"><tr><td align="center" style="padding:20px 18px;">\n` +
          `<p class="code" style="margin:0;font-family:${EMAIL_CODE_FONT};font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:${C.navy};">${e(block.code)}</p>\n` +
          `</td></tr></table>`,
      );
    case 'count':
      return row(
        '12px 32px 4px',
        `<table role="presentation" width="100%" style="background:${C.orangeTint};border-radius:12px;"><tr>\n` +
          `<td style="padding:16px 18px;"><p style="margin:0;font-size:14px;line-height:20px;color:${C.muted};">${e(block.label)}</p>\n` +
          `<p style="margin:2px 0 0;font-size:34px;line-height:40px;font-weight:800;color:${C.navy};">${e(block.count)}</p></td>\n` +
          (block.note === undefined
            ? ''
            : `<td width="55%" style="padding:16px 18px;font-size:14px;line-height:22px;color:${C.text};">${e(block.note)}</td>`) +
          `</tr></table>`,
      );
    case 'notice': {
      const tone = EMAIL_NOTICE[block.tone];
      return row(
        '12px 32px 4px',
        `<table role="presentation" width="100%" style="background:${tone.bg};border-radius:12px;"><tr>\n` +
          `<td width="4" style="background:${tone.bar};border-radius:${rtl ? '0 12px 12px 0' : '12px 0 0 12px'};font-size:0;">&nbsp;</td>\n` +
          `<td style="padding:12px 16px;font-size:14px;line-height:22px;color:${C.text};">${e(block.text)}</td></tr></table>`,
      );
    }
    case 'detail':
      return row(
        '8px 32px 0',
        `<p style="margin:0;font-size:13px;line-height:20px;color:${C.muted};">${e(block.text)}</p>`,
      );
  }
}

function actionHtml(action: MailAction, primary: boolean, settings: MailLayoutSettings): string {
  const href =
    action.tracking === true
      ? trackingHref(action.url, settings)
      : safeHref(action.url, settings.linkOrigins);
  const [bg, fg, border] = primary ? [C.orange, C.navy, C.orange] : [C.surface, C.navy, C.navy];
  const note =
    action.note === undefined
      ? ''
      : `<p style="margin:10px 0 0;font-size:13px;line-height:20px;color:${C.muted};">${e(action.note)}</p>`;
  const label =
    href === null
      ? `<span style="display:inline-block;padding:13px 28px;font-size:16px;line-height:22px;font-weight:800;color:${fg};">${e(action.label)}</span>`
      : `<a href="${href}" style="display:inline-block;padding:13px 28px;font-family:${EMAIL_FONT};font-size:16px;line-height:22px;font-weight:800;color:${fg};text-decoration:none;border-radius:10px;">${e(action.label)}</a>`;
  return row(
    '16px 32px 4px',
    `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${bg}" style="border-radius:10px;border:2px solid ${border};">\n` +
      `${label}\n</td></tr></table>${note}`,
  );
}

/** A footer line with "Label: URL" or "Label: address" (also with "：") turned into a link (marketing footer). */
function footerLineHtml(line: string, origins: readonly string[]): string {
  const match = /^(.*?)(?::\s+|：\s*)([^\s：]+)$/u.exec(line);
  if (match !== null) {
    const [, label, target] = match as unknown as [string, string, string];
    // The raw URL is never shown in HTML (section 5, rule 7): the label is the link.
    const url = safeHref(target, origins);
    if (url !== null)
      return `<a href="${url}" style="color:#FFFFFF;font-weight:700;">${e(label)}</a>`;
    const mail = mailtoHref(target);
    if (mail !== null)
      return `${e(label)}: <a href="${mail}" style="color:#FFFFFF;">${e(target)}</a>`;
  }
  return e(line);
}

/** Each " · " part stays on one line, so a phone breaks between parts, never inside an address. */
function companyLineHtml(line: string): string {
  return line
    .split(' · ')
    .map((part) => `<span style="white-space:nowrap;">${e(part)}</span>`)
    .join(' · ');
}

function footerHtml(doc: MailDocument, settings: MailLayoutSettings, base: string): string {
  const lines: string[] = [];
  if (doc.marketingFooter !== null) {
    lines.push(...doc.marketingFooter.map((line) => footerLineHtml(line, settings.linkOrigins)));
  } else {
    lines.push(e(footerLineOf(doc)));
    if (settings.supportEmail !== null) {
      const href = mailtoHref(settings.supportEmail);
      lines.push(
        href === null
          ? `Need help? ${e(settings.supportEmail)}`
          : `Need help? <a href="${href}" style="color:#FFFFFF;font-weight:700;">${e(settings.supportEmail)}</a>`,
      );
    }
  }
  const legal = lines
    .map(
      (line) =>
        `<p style="margin:0 0 6px;font-size:12px;line-height:19px;color:#FFFFFF;">${line}</p>`,
    )
    .join('');
  const company =
    settings.companyLine === null
      ? ''
      : `<p style="margin:6px 0 0;font-size:12px;line-height:19px;color:#B8C4D6;">${companyLineHtml(settings.companyLine)}</p>`;
  const logo = EMAIL_LOGO.footer;
  return (
    `<tr><td style="padding:28px 0 0;"></td></tr>\n` +
    `<tr><td bgcolor="${C.navy}" style="background:${C.navy};"><table role="presentation" width="100%"><tr><td class="px" align="center" style="padding:24px 32px;">\n` +
    `<img src="${e(`${base}/${logo.file}`)}" width="${logo.width}" height="${logo.height}" alt="${EMAIL_LOGO.alt}" style="width:${logo.width}px;height:${logo.height}px;margin:0 auto 14px;">\n` +
    `${legal}${company}\n</td></tr></table></td></tr>\n`
  );
}

/**
 * The HTML part (standard sections 2, 4 and 9): table layout, inline CSS, 600 px, one phone media
 * query, `lang` and `dir`, light colour scheme only, hosted PNG logos. Every value is
 * HTML-escaped; a URL is a link target only when it is http(s). Null when the Market sends no
 * HTML part or has no asset base for the logos.
 */
export function renderHtml(
  doc: MailDocument,
  subject: string,
  settings: MailLayoutSettings,
  topic?: MarketingTopic,
): string | null {
  if (!settings.html || settings.assetBaseUrl === null) return null;
  const base = settings.assetBaseUrl.replace(/\/+$/u, '');
  const language = settings.locale.split('-')[0] ?? 'en';
  const dir = RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr';
  const align = dir === 'rtl' ? 'right' : 'left';
  const family =
    doc.family === 'marketing' && topic !== undefined
      ? { ...EMAIL_FAMILY.marketing, label: MARKETING_TOPIC_LABEL[topic] }
      : EMAIL_FAMILY[doc.family];
  const header = EMAIL_LOGO.header;
  const smallPrint = doc.smallPrint
    .map((line) =>
      row(
        '6px 32px 0',
        `<p style="margin:0;font-size:13px;line-height:20px;color:${C.muted};">${e(line)}</p>`,
      ),
    )
    .join('');
  return (
    `<!DOCTYPE html>\n<html lang="${e(settings.locale)}" dir="${dir}">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta name="color-scheme" content="light">\n<meta name="supported-color-schemes" content="light">\n` +
    `<title>${e(subject)}</title>\n` +
    `<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;700;800&amp;display=swap" rel="stylesheet">\n` +
    `<style>\nbody{margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;}\n` +
    `table{border-collapse:separate;border-spacing:0;} img{border:0;display:block;}\n` +
    `@media (max-width:620px){ .container{width:100%!important;} .px{padding-left:20px!important;padding-right:20px!important;}\n` +
    ` .h1{font-size:24px!important;line-height:32px!important;} .code{font-size:30px!important;letter-spacing:6px!important;} }\n</style>\n</head>\n` +
    `<body style="margin:0;padding:0;background:${C.page};">\n` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${e(doc.preheader)}&#8204;&nbsp;&#8204;&nbsp;&#8204;&nbsp;</div>\n` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};">\n` +
    `<tr><td align="center" style="padding:24px 12px;">\n` +
    `<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px;background:${C.surface};border:1px solid ${C.border};border-radius:16px;overflow:hidden;font-family:${EMAIL_FONT};text-align:${align};">\n` +
    `<tr><td style="height:6px;background:${C.orange};font-size:0;line-height:0;">&nbsp;</td></tr>\n` +
    `<tr><td class="px" style="padding:22px 32px;border-bottom:1px solid ${C.border};">\n` +
    `<img src="${e(`${base}/${header.file}`)}" width="${header.width}" height="${header.height}" alt="${EMAIL_LOGO.alt}" style="width:${header.width}px;height:${header.height}px;"></td></tr>\n` +
    row(
      '28px 32px 4px',
      `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${family.pillBg};color:${family.pillText};font-size:12px;line-height:18px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;">${e(family.label)}</span>\n` +
        `<h1 class="h1" style="margin:12px 0 12px;font-size:28px;line-height:36px;font-weight:800;color:${C.navy};">${e(doc.heading)}</h1>`,
    ) +
    doc.blocks.map((block) => blockHtml(block, dir === 'rtl')).join('') +
    // A tracking button that may not link is left out: it would do nothing (the plain text has the link).
    doc.actions
      .filter(({ tracking, url }) => tracking !== true || trackingHref(url, settings) !== null)
      .map((action, index) => actionHtml(action, index === 0, settings))
      .join('') +
    (smallPrint === '' ? '' : `<tr><td style="padding:10px 0 0;"></td></tr>\n${smallPrint}`) +
    footerHtml(doc, settings, base) +
    `</table></td></tr></table>\n</body></html>\n`
  );
}
