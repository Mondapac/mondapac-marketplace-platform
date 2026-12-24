// The page preview route's read (page editor PR 1.1). The admin's Preview window opens
// `/page-preview?token=…`; this sends the one-time token to the API in a POST body (never in a URL
// the API logs) and gets the page version, its showcases and the notes. The token is spent by that
// read, so the answer is used for this render only: it is never cached or shared, and a reload
// shows "This preview has ended". Nothing here trusts the answer: the page body goes through the
// same parsers as the public page read, and the notes are checked below.
import 'server-only';
import { headers } from 'next/headers';
import { cache } from 'react';
import { apiSendWith, type ApiRead } from '../storefront/api.ts';
import { storefrontApiConfig } from '../storefront/config.ts';
import { isObject } from '../storefront/home-source.ts';

const TOKEN = /^mpp1_[A-Za-z0-9_-]{43}$/u;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const NOTE_STATUSES = ['draft', 'scheduled', 'ended', 'paused', 'archived'] as const;
const SLIDER_NOTE_STATUSES = ['draft', 'paused', 'empty', 'changes', 'nothing'] as const;
const PAGE_KINDS = new Set(['system', 'dynamic']);

/** A well-formed preview token, or null. */
export const previewToken = (value: unknown): string | null =>
  typeof value === 'string' && TOKEN.test(value) ? value : null;

export interface PreviewNote {
  readonly id: string;
  readonly name: string;
  readonly status: (typeof NOTE_STATUSES)[number];
  readonly shown: boolean;
}

/**
 * A slider of the page buyers do not see now: never published, paused, or with no slide to show.
 * Of the slider whose editor opened the preview also: drawn with `changes` that are not published,
 * drawn though `paused`, or `nothing` to show in the version it was opened for.
 */
export interface PreviewSliderNote {
  readonly id: string;
  readonly name: string;
  readonly status: (typeof SLIDER_NOTE_STATUSES)[number];
  readonly shown: boolean;
}

export type PreviewRead =
  | {
      readonly kind: 'page';
      readonly version: 'draft' | 'published' | 'earlier';
      /** What the template is drawn like: the home page, a landing page or an information page. */
      readonly draw: 'home' | 'landing' | 'info';
      /** A system page's key (an information page's name), else null. */
      readonly key: string | null;
      /** The public page answer's shape, for the public parsers. */
      readonly page: ApiRead<unknown> & { readonly kind: 'ok' };
      /** The `GET search/showcases` answer's shape, for the public showcase parser. */
      readonly showcases: unknown;
      readonly notes: readonly PreviewNote[];
      readonly sliderNotes: readonly PreviewSliderNote[];
    }
  /** Malformed, unknown, spent or expired, or the admin no longer may: all alike. */
  | { readonly kind: 'ended' }
  | { readonly kind: 'failed' };

/** The notes of an answer whose statuses are `statuses`, bounded and checked; the rest is left out. */
function checkedNotes<S extends string>(value: unknown, statuses: readonly S[]) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((note: unknown) => {
    if (!isObject(note)) return [];
    const { id, name, shown } = note;
    if (typeof id !== 'string' || !ID.test(id)) return [];
    if (typeof name !== 'string' || name.length === 0 || name.length > 120) return [];
    const status = statuses.find((entry) => entry === note.status);
    return status === undefined ? [] : [{ id, name, status, shown: shown === true }];
  });
}

/** The notes on the page's showcases. */
export const notesOf = (value: unknown): PreviewNote[] => checkedNotes(value, NOTE_STATUSES);

/** The notes on the page's sliders. */
export const sliderNotesOf = (value: unknown): PreviewSliderNote[] =>
  checkedNotes(value, SLIDER_NOTE_STATUSES);

/** How a template is drawn, or null for one the preview does not draw. */
export function drawOf(templateKey: unknown): 'home' | 'landing' | 'info' | null {
  if (templateKey === 'system.home') return 'home';
  if (templateKey === 'system.info') return 'info';
  if (
    templateKey === 'campaign-landing' ||
    templateKey === 'brand-page' ||
    templateKey === 'product-spotlight' ||
    templateKey === 'info-page' ||
    templateKey === 'system.membership'
  ) {
    return 'landing';
  }
  return null;
}

/** What an answer says, checked; `failed` for any shape that is not a preview. */
export function previewFrom(body: unknown): PreviewRead {
  if (!isObject(body)) return { kind: 'failed' };
  const version = body.version;
  if (version !== 'draft' && version !== 'published' && version !== 'earlier') {
    return { kind: 'failed' };
  }
  const answer = body.page;
  if (!isObject(answer) || answer.kind !== 'page' || !isObject(answer.page)) {
    return { kind: 'failed' };
  }
  const page = answer.page;
  if (typeof page.kind !== 'string' || !PAGE_KINDS.has(page.kind)) return { kind: 'failed' };
  const draw = drawOf(page.templateKey);
  if (draw === null) return { kind: 'failed' };
  const key = page.kind === 'system' && typeof page.key === 'string' ? page.key : null;
  return {
    kind: 'page',
    version,
    draw,
    key,
    page: { kind: 'ok', body: answer },
    showcases: body.showcases,
    notes: notesOf(body.notes),
    sliderNotes: sliderNotesOf(body.sliderNotes),
  };
}

/**
 * Spends the token and reads the preview. One read per render (React's request cache), so the
 * page and anything else in the same render never spend it twice.
 */
export const readPagePreview = cache(async (token: string): Promise<PreviewRead> => {
  const answer = await apiSendWith<unknown>(
    storefrontApiConfig(),
    await headers(),
    'search/page-preview',
    { method: 'POST', body: { token } },
  );
  if (answer.kind === 'ok') return previewFrom(answer.body);
  if (answer.kind === 'failed' && answer.code === 'search.preview-invalid')
    return { kind: 'ended' };
  // The API is off (sample mode): there is nothing to preview.
  if (answer.kind === 'off') return { kind: 'ended' };
  return { kind: 'failed' };
});
