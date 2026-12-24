import type { Placement } from './page-types.ts';

/** Words for the summary line; `values` fills `{name}` places. */
export type Say = (key: string, values?: Record<string, string | number>) => string;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const spansText = (value: unknown): string =>
  list(value)
    .map((span) => text(record(span).text))
    .join(' ')
    .trim();

/** The first words a text block shows: its first heading or paragraph. */
function blockText(blocks: unknown): string {
  for (const block of list(blocks)) {
    const entry = record(block);
    const found =
      entry.type === 'heading'
        ? text(entry.text)
        : entry.type === 'paragraph'
          ? spansText(entry.spans)
          : spansText(list(entry.items)[0]);
    if (found !== '') return found;
  }
  return '';
}

/** One line that tells a module apart from its neighbours in a slot. */
export function summaryOf(placement: Placement, say: Say): string {
  const config = placement.config;
  const count = list(config.items).length;
  switch (placement.module) {
    case 'banner':
      return text(config.title);
    case 'category-circles': {
      const chosen = list(config.categoryIds).length;
      return chosen > 0 ? say('summary-circles-chosen', { count: chosen }) : text(config.title);
    }
    case 'sellers-near-you':
      return say('summary-sellers', { limit: Number(config.limit ?? 8) });
    case 'product-shelf': {
      const kind = text(record(config.source).kind);
      return say('summary-shelf', {
        source: say(`source-name-${kind}`),
        limit: Number(config.limit ?? 12),
      });
    }
    case 'info-strip':
      return say('summary-strip', { count });
    case 'tiles':
      return say('summary-tiles', { count });
    case 'text-block':
      return (
        blockText(config.blocks) || say('summary-blocks', { count: list(config.blocks).length })
      );
    case 'image-text':
      return text(config.heading);
    case 'faq':
      return text(config.title) || say('summary-faq', { count });
    case 'brand-header':
      return text(config.name);
    case 'product-spotlight':
      return text(config.heading) || say('summary-spotlight');
    case 'plan-cards':
    case 'plan-comparison':
    case 'my-membership':
    case 'plan-calculator':
      // Without a program there is nothing to draw, and the page cannot be published.
      return text(config.programId) === '' ? say('summary-no-program') : '';
    default:
      return '';
  }
}

/** What a module row writes under the type label (design v4 section 8). */
export interface RowText {
  /** The bold line; empty: nothing to write (it would only repeat the type's name). */
  readonly title: string;
  /** The line is a summary or "No title yet", not the module's own words: muted. */
  readonly standIn: boolean;
  /** The third line; empty: none. */
  readonly detail: string;
}

/** The module's own words: its title, heading or name; a text block's first words. */
function ownTitle(placement: Placement): string {
  const config = placement.config;
  const typed = [config.title, config.heading, config.name].map(text).find((v) => v.trim() !== '');
  return typed ?? (placement.module === 'text-block' ? blockText(config.blocks) : '');
}

export function rowText(
  placement: Placement,
  typeName: string,
  say: Say,
  libraryName?: string,
): RowText {
  // A showcase's or slider's words are its own: until they are read the row says nothing for it.
  if (placement.module === 'showcase' || placement.module === 'slider') {
    const title = libraryName === typeName ? '' : (libraryName ?? '');
    return { title, standIn: false, detail: '' };
  }
  const own = ownTitle(placement);
  const summary = summaryOf(placement, say);
  const tiles =
    placement.module === 'tiles'
      ? list(placement.config.items)
          .map((item) => text(record(item).title))
          .filter((title) => title !== '')
          .join(', ')
      : '';
  const line = own || summary || say('no-title');
  return {
    title: line === typeName ? '' : line,
    standIn: own === '',
    detail: tiles || (own !== '' && summary !== own ? summary : ''),
  };
}
