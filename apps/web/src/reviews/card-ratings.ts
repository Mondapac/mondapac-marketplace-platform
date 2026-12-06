import { cardRatingsOf, type CardRating } from './reviews-model.ts';

// The stars on product cards. Every card asks for its own product; the asks of one moment travel
// as one request to `/api/product-ratings` (at most 48 ids), and each answer is kept for a minute.
// "Off" (the Market's reviews switch, or the site not on the API) is remembered too, so a page of
// cards makes one request, not one per card. A failed read shows nothing and is not remembered.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const MAX_IDS = 48;
const KEEP_MS = 60_000;
const WAIT_MS = 25;

type Waiter = (rating: CardRating | null) => void;

const known = new Map<string, { readonly at: number; readonly rating: CardRating | null }>();
const waiting = new Map<string, Waiter[]>();
let offUntil = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Forgets everything kept (tests). */
export function forgetCardRatings(): void {
  known.clear();
  waiting.clear();
  offUntil = 0;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

/** The product's stars, or null when it has no review, reviews are off or the read failed. */
export function cardRatingOf(productId: string): Promise<CardRating | null> {
  const id = productId.toLowerCase();
  if (!UUID.test(id)) return Promise.resolve(null);
  const now = Date.now();
  if (now < offUntil) return Promise.resolve(null);
  const kept = known.get(id);
  if (kept !== undefined && now - kept.at < KEEP_MS) return Promise.resolve(kept.rating);
  return new Promise((resolve) => {
    const list = waiting.get(id);
    if (list === undefined) waiting.set(id, [resolve]);
    else list.push(resolve);
    timer ??= setTimeout(() => void flush(), WAIT_MS);
  });
}

async function flush(): Promise<void> {
  timer = null;
  const batch = [...waiting.entries()];
  waiting.clear();
  for (let start = 0; start < batch.length; start += MAX_IDS) {
    await ask(batch.slice(start, start + MAX_IDS));
  }
}

async function ask(part: readonly (readonly [string, Waiter[]])[]): Promise<void> {
  const settle = (rating: (id: string) => CardRating | null) => {
    for (const [id, waiters] of part) for (const waiter of waiters) waiter(rating(id));
  };
  try {
    const response = await fetch(`/api/product-ratings?ids=${part.map(([id]) => id).join(',')}`, {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (response.status === 404) {
      offUntil = Date.now() + KEEP_MS;
      settle(() => null);
      return;
    }
    const ratings = response.ok ? cardRatingsOf(await response.json()) : null;
    if (ratings === null) {
      settle(() => null);
      return;
    }
    const byId = new Map(ratings.map((rating) => [rating.productId, rating]));
    const at = Date.now();
    for (const [id] of part) known.set(id, { at, rating: byId.get(id) ?? null });
    settle((id) => byId.get(id) ?? null);
  } catch {
    settle(() => null);
  }
}
