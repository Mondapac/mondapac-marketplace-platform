// Buyer reviews of the AU scenario (reviews v2, phase 0): written on collected orders only, because
// a buyer may review only what they received (verified buyers). Each entry names the order of
// buyers.mjs and a product of that order. Texts are plain grocery wording (no claim word: the
// catalog's claim words never appear in a review the loader writes).

/** Product reviews: order key, store, product, rating, title and text (both optional). */
export const PRODUCT_REVIEWS = [
  {
    key: 'alex-4-sourdough',
    order: 'alex-4',
    store: 'paddington',
    product: 'sourdough',
    rating: 5,
    title: 'Best sourdough this side of the river',
    body: 'Crisp crust, soft inside, and it keeps for three days. We pick one up every weekend now.',
  },
  {
    key: 'khalid-1-bbq-pack',
    order: 'khalid-1',
    store: 'logan-road',
    product: 'bbq-pack',
    rating: 5,
  },
  {
    key: 'emma-1-mangoes',
    order: 'emma-1',
    store: 'toowoomba',
    product: 'mangoes',
    rating: 5,
    title: 'Sweet and ripe',
    body: 'Every mango was ready to eat on the day I collected them.',
  },
  { key: 'emma-1-potatoes', order: 'emma-1', store: 'toowoomba', product: 'potatoes', rating: 4 },
  {
    key: 'reza-1-lamb-shoulder',
    order: 'reza-1',
    store: 'kedron',
    product: 'lamb-shoulder',
    rating: 5,
    title: 'Tender and well trimmed',
    body: 'Slow cooked it for five hours and it fell off the bone. Very little fat to cut away.',
  },
  { key: 'reza-1-lamb-mince', order: 'reza-1', store: 'kedron', product: 'lamb-mince', rating: 3 },
  {
    key: 'hana-1-almonds',
    order: 'hana-1',
    store: 'inala',
    product: 'almonds',
    rating: 5,
    title: 'Fresh and crunchy',
    body: 'Good size bag and none of them were stale.',
  },
  {
    key: 'hana-1-apricots',
    order: 'hana-1',
    store: 'inala',
    product: 'apricots',
    rating: 2,
    title: 'A bit dry',
    body: 'Some of the apricots were harder than I expected. The taste was fine.',
  },
  {
    key: 'tariq-1-jasmine-rice',
    order: 'tariq-1',
    store: 'sunnybank',
    product: 'jasmine-rice',
    rating: 4,
    title: 'Good everyday rice',
    body: 'Cooks evenly and smells lovely.',
    anonymous: true,
  },
  {
    key: 'lina-1-yoghurt',
    order: 'lina-1',
    store: 'moorooka',
    product: 'yoghurt',
    rating: 5,
    title: 'Thick and creamy',
    body: 'Just like the yoghurt my mother used to make.',
  },
  // Held for a moderator: the repeated letters are a spam signal (Market autoChecks), so it waits
  // in Admin › Reviews moderation and is not in the average until looked at.
  {
    key: 'lina-1-baba-ghanoush',
    order: 'lina-1',
    store: 'moorooka',
    product: 'baba-ghanoush',
    rating: 5,
    title: 'Smoky',
    body: 'Soooooooooo smoky and good, we finished the tub in one night!',
    expect: 'held',
  },
  {
    key: 'fatima-2-barramundi',
    order: 'fatima-2',
    store: 'mt-gravatt',
    product: 'barramundi',
    rating: 1,
    title: 'Not happy',
    body: 'The fillet was smaller than in the photo and the staff at this place are useless.',
  },
  {
    key: 'omar-2-baharat',
    order: 'omar-2',
    store: 'coorparoo',
    product: 'baharat',
    rating: 4,
    title: 'Fragrant blend',
    body: 'Great in a lamb stew. I would like a bigger jar.',
  },
];

/** Seller ratings, one per collected seller order; one says it did not arrive OK. */
export const SELLER_RATINGS = [
  { order: 'alex-4', store: 'paddington', satisfaction: 5, asDescribed: true, arrivedOk: true },
  { order: 'emma-1', store: 'toowoomba', satisfaction: 5, asDescribed: true, arrivedOk: true },
  { order: 'reza-1', store: 'kedron', satisfaction: 5, asDescribed: true, arrivedOk: true },
  { order: 'hana-1', store: 'inala', satisfaction: 4, asDescribed: true, arrivedOk: true },
  { order: 'tariq-1', store: 'sunnybank', satisfaction: 4, asDescribed: true, arrivedOk: true },
  { order: 'lina-1', store: 'moorooka', satisfaction: 5, asDescribed: true, arrivedOk: true },
  {
    order: 'fatima-2',
    store: 'mt-gravatt',
    satisfaction: 2,
    asDescribed: false,
    arrivedOk: false,
    reasonCode: 'temperature',
  },
];

/** Store replies under a published review. */
export const SELLER_REPLIES = [
  {
    review: 'reza-1-lamb-shoulder',
    store: 'kedron',
    body: 'Thank you! Five hours is exactly how we cook it at home too.',
  },
  {
    review: 'hana-1-apricots',
    store: 'inala',
    body: 'Sorry about that. The new season apricots arrive next week; ask for a fresh bag at the counter.',
  },
];

/** A store reports a review to the moderators (reason from the closed list). */
export const SELLER_REPORTS = [
  { review: 'fatima-2-barramundi', store: 'mt-gravatt', reasonCode: 'abusive' },
];

/** Helpful votes: another buyer marks a published review helpful. */
export const HELPFUL_VOTES = [
  { review: 'alex-4-sourdough', buyer: 'emma' },
  { review: 'alex-4-sourdough', buyer: 'reza' },
  { review: 'alex-4-sourdough', buyer: 'hana' },
  { review: 'reza-1-lamb-shoulder', buyer: 'khalid' },
  { review: 'reza-1-lamb-shoulder', buyer: 'omar' },
  { review: 'hana-1-apricots', buyer: 'lina' },
];

export const REVIEWS = {
  products: PRODUCT_REVIEWS,
  sellerRatings: SELLER_RATINGS,
  replies: SELLER_REPLIES,
  reports: SELLER_REPORTS,
  votes: HELPFUL_VOTES,
};
