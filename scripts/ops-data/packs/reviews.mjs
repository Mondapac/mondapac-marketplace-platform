// Pack "reviews" (reviews v2, phase 0): switches buyer reviews on for the Market and writes the
// scenario's reviews through the same API the buyer site and the seller panel use: product reviews
// with and without text, one held for a moderator (a spam signal of the Market's auto checks; those
// held only for the loader's own fast delivery are published by the admins), seller ratings (one
// "did not arrive OK"), store replies, a store's report and other buyers' helpful votes. Only
// collected orders are reviewed: a buyer may review only what they received.
//
// The switch is the live Market setting `reviews-status` (no row means off): the platform admin
// moves it to `on` on Settings › Reviews with a fresh two-step code (`settings.reviews.change`), as
// the panel does. Idempotent: what the buyer's
// own lists already show is not written again, and the loader's state remembers the replies,
// reports and votes. State: state.reviews = { ids: { <review key>: reviewId }, replies, reports,
// votes } (each a map of done keys).
import { stepUp } from '../lib.mjs';
import { signedInBuyer } from './orders.mjs';
import { NOTE, settle, write } from './requests.mjs';

const SETTINGS = '/settings/admin/reviews';
const STATUS = 'reviews-status';

const statusOf = (page) => page.settings.find((row) => row.code === STATUS);

/** Switches reviews on for the Market (a real change asks a fresh two-step code). */
export async function switchReviewsOn({ admin, reviewer, secret, log }) {
  const current = statusOf(await admin.ok('GET', SETTINGS));
  if (current?.value === 'on') {
    log('  reviews already on');
    return;
  }
  await stepUp(admin, secret, 'settings.reviews.change');
  const pending = [];
  const changes = [{ code: STATUS, value: 'on', expectedVersion: current?.version ?? 0 }];
  await write(admin, 'PUT', SETTINGS, { changes, note: NOTE }, pending, 'reviews on');
  await settle(reviewer, pending, log);
  const after = statusOf(await admin.ok('GET', SETTINGS));
  if (after?.value !== 'on') throw new Error(`reviews did not turn on (status ${after?.value})`);
  log('  reviews switched on for the Market');
}

/** The signal of an order collected within five minutes of its payment (reviews v2 phase 4). */
export const FAST_DELIVERY_SIGNAL = 'delivered-too-fast';

/**
 * Publishes the reviews that wait for a moderator only because the loader collects an order within
 * moments of paying for it; a review held for its words stays held. Each action spends its own
 * two-step code and a code lives 30 seconds, so the two admins take turns. Answers how many.
 */
export async function publishFastDeliveries({ moderators, reviewIds, log }) {
  let published = 0;
  for (const id of reviewIds) {
    const { session, secret } = moderators[published % moderators.length];
    const path = `/reviews/admin/moderation/${id}`;
    const review = await session.ok('GET', path);
    if (review.status !== 'held') continue;
    const { signalCodes } = review;
    if (signalCodes.length !== 1 || signalCodes[0] !== FAST_DELIVERY_SIGNAL) continue;
    if (published === 0)
      log('  publishing the reviews held for a fast delivery (a two-step code each, some minutes)');
    await stepUp(session, secret, 'reviews.review.moderate');
    await session.ok('POST', `${path}/publish`, { reasonCode: 'checked-ok' });
    published += 1;
  }
  return published;
}

/**
 * The id a buyer votes with. The site shows a review under a public id of its own, never the id its
 * author and the seller see, so it is looked up on the product's public list by its words.
 */
export async function publicReviewId(
  session,
  productId,
  { key, rating, title = null, body = null },
) {
  const list = await session.ok('GET', `/reviews/products/${productId}`);
  const shown = list.reviews.find(
    (row) => row.rating === rating && row.title === title && row.body === body,
  );
  if (shown === undefined) throw new Error(`review ${key} is not on the product's public list`);
  return shown.id;
}

/** The scenario's orders that were collected (only those can be reviewed). */
function collected(state, orderKey) {
  const stage = state.orders?.[orderKey]?.stage;
  return stage === 'collected' || stage === 'refunded';
}

export async function reviewsPack({
  admin,
  reviewer,
  scenario,
  sessions,
  state,
  save,
  password,
  log,
}) {
  const plan = scenario.reviews;
  if (plan === undefined) {
    log('  this scenario has no reviews');
    return;
  }
  await switchReviewsOn({ admin, reviewer, secret: state.admin.secret, log });
  state.reviews ??= { ids: {}, replies: {}, reports: {}, votes: {} };
  const done = state.reviews;
  const market = scenario.market;
  const orderOf = new Map(scenario.orders.map((entry) => [entry.key, entry]));
  const buyerOf = new Map(scenario.buyers.map((buyer) => [buyer.key, buyer]));
  const sellerId = (store) => {
    const id = state.sellers?.[store]?.sellerId;
    if (!id) throw new Error(`no seller id for store ${store} (run the sellers pack first)`);
    return id;
  };
  const productId = (key) => {
    const id = state.products?.[key]?.productId;
    if (!id) throw new Error(`no product id for ${key} (run the products pack first)`);
    return id;
  };

  // One signed-in session per buyer, made only when needed.
  const buyerSessions = new Map();
  const buyerSession = async (key) => {
    if (!buyerSessions.has(key)) {
      const buyer = buyerOf.get(key);
      if (!buyer) throw new Error(`unknown buyer ${key}`);
      const { session } = await signedInBuyer(buyer, password, market, true);
      buyerSessions.set(key, session);
    }
    return buyerSessions.get(key);
  };

  // Product reviews and seller ratings, buyer by buyer.
  const counts = { published: 0, held: 0, ratings: 0, skipped: 0 };
  const byBuyer = new Map();
  for (const review of plan.products) {
    const buyer = orderOf.get(review.order)?.buyer;
    if (!buyer) throw new Error(`review ${review.key}: unknown order ${review.order}`);
    byBuyer.set(buyer, [...(byBuyer.get(buyer) ?? []), { kind: 'review', ...review }]);
  }
  for (const rating of plan.sellerRatings) {
    const buyer = orderOf.get(rating.order)?.buyer;
    if (!buyer) throw new Error(`rating ${rating.order}: unknown order`);
    byBuyer.set(buyer, [...(byBuyer.get(buyer) ?? []), { kind: 'rating', ...rating }]);
  }
  for (const [buyerKey, items] of byBuyer) {
    const ready = items.filter((item) => collected(state, item.order));
    counts.skipped += items.length - ready.length;
    if (ready.length === 0) continue;
    const session = await buyerSession(buyerKey);
    const mine = await session.ok('GET', '/reviews/me');
    const reviewed = new Map(mine.reviews.map((row) => [row.productId, row]));
    const ratedSellers = new Set(mine.sellerRatings.map((row) => row.sellerId));
    const open = await session.ok('GET', '/reviews/me/to-review');
    for (const item of ready) {
      if (item.kind === 'review') {
        const product = productId(item.product);
        const existing = reviewed.get(product);
        if (existing) {
          done.ids[item.key] = existing.id;
          continue;
        }
        const answer = await session.ok('POST', '/reviews/products', {
          productId: product,
          rating: item.rating,
          ...(item.title === undefined ? {} : { title: item.title }),
          ...(item.body === undefined ? {} : { body: item.body }),
          anonymous: item.anonymous === true,
          locale: scenario.locale,
        });
        done.ids[item.key] = answer.review.id;
        if (answer.review.status === 'held') counts.held += 1;
        else counts.published += 1;
        if (item.expect !== undefined && answer.review.status !== item.expect)
          throw new Error(`review ${item.key}: ${answer.review.status}, expected ${item.expect}`);
        save();
      } else {
        const seller = sellerId(item.store);
        // Already rated: the buyer's own list says so, and the open list no longer has it.
        if (ratedSellers.has(seller)) continue;
        const part = open.sellerOrders.find((row) => row.sellerId === seller);
        if (!part) throw new Error(`rating ${item.order}: no open seller order of ${item.store}`);
        await session.ok('POST', `/reviews/seller-orders/${part.sellerOrderId}/rating`, {
          satisfaction: item.satisfaction,
          asDescribed: item.asDescribed,
          arrivedOk: item.arrivedOk,
          ...(item.reasonCode === undefined ? {} : { reasonCode: item.reasonCode }),
        });
        counts.ratings += 1;
      }
    }
  }
  save();

  // A held review takes no reply, report or vote.
  const checked = await publishFastDeliveries({
    moderators: [
      { session: reviewer, secret: state.reviewer.secret },
      { session: admin, secret: state.admin.secret },
    ],
    reviewIds: Object.values(done.ids),
    log,
  });
  if (checked > 0) log(`  ${checked} reviews checked and published by the admins`);

  // Store replies and reports, as the store's owner in the seller panel.
  const store = (key) => {
    const session = sessions.get(key);
    if (!session) throw new Error(`no signed-in store ${key} (run the sellers pack first)`);
    return session;
  };
  let replies = 0;
  for (const reply of plan.replies) {
    const id = done.ids[reply.review];
    if (!id || done.replies[reply.review]) continue;
    const answer = await store(reply.store).request('POST', `/reviews/seller/${id}/reply`, {
      body: reply.body,
    });
    // 409: an earlier run replied and stopped before it saved.
    if (answer.status !== 409 && (answer.status < 200 || answer.status > 299))
      throw new Error(`reply ${reply.review}: ${answer.status} ${JSON.stringify(answer.body)}`);
    done.replies[reply.review] = true;
    replies += 1;
    save();
  }
  let reports = 0;
  for (const report of plan.reports) {
    const id = done.ids[report.review];
    if (!id || done.reports[report.review]) continue;
    await store(report.store).ok('POST', `/reviews/seller/${id}/report`, {
      reasonCode: report.reasonCode,
    });
    done.reports[report.review] = true;
    reports += 1;
    save();
  }

  // Helpful votes from other buyers (voting twice is one vote, so a rerun is harmless).
  let votes = 0;
  for (const vote of plan.votes) {
    const review = plan.products.find((entry) => entry.key === vote.review);
    const key = `${vote.review}:${vote.buyer}`;
    if (!done.ids[vote.review] || done.votes[key]) continue;
    const session = await buyerSession(vote.buyer);
    const id = await publicReviewId(session, productId(review.product), review);
    await session.ok('PUT', `/reviews/products/${id}/helpful`, {});
    done.votes[key] = true;
    votes += 1;
    save();
  }
  log(
    `  ${counts.published} reviews published, ${counts.held} held for a moderator, ` +
      `${counts.ratings} seller ratings, ${replies} replies, ${reports} reports, ${votes} helpful votes` +
      (counts.skipped > 0 ? ` (${counts.skipped} waiting for their order to be collected)` : ''),
  );
}
