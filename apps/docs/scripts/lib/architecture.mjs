// The facts behind the architecture diagrams, read from the code: which modules there are, which
// ones each uses, and who listens to whose events. Only the grouping and the one-line descriptions
// are written by hand; a module without them stops the build.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, walk } from './repo.mjs';

const MODULES = join(REPO, 'apps/api/src/modules');

export const AREAS = [
  {
    title: 'Accounts and access',
    icon: 'users',
    modules: {
      identity: 'Accounts, sign-in, sessions, roles and permissions of every kind of user',
      sellers: 'The business file, documents, store profile and state of each seller',
      customers: 'The buyer’s profile and addresses, and the customer pages of both panels',
      memberships: 'Plans of sellers and of the buyer club, and what each plan allows',
      agents: 'Marketers who bring sellers: join codes, rates and statements',
      security: 'The security centre: events, checks and alerts for admins',
    },
  },
  {
    title: 'Products and trust',
    icon: 'package',
    modules: {
      catalog: 'Categories, attributes, brands, products and the offers of sellers',
      certification: 'Certificates, issuers and the only decision about a certified badge',
      inventory: 'Stock levels, stock locations and reservations',
      pricing: 'Prices, sale prices, cost and the check of sudden price jumps',
      search: 'The search index, filters and suggestions of the buyer site',
    },
  },
  {
    title: 'Buying and delivery',
    icon: 'store',
    modules: {
      cart: 'The cart of a guest or a buyer',
      ordering: 'Checkout, orders, their steps, cancellations and refunds',
      shipping: 'Delivery methods, quotes, couriers and courier invoices',
      tax: 'Tax rates of a Market and the tax of each line',
      returns: 'Empty today: refunds live in ordering',
    },
  },
  {
    title: 'Money',
    icon: 'wallet',
    modules: {
      payments: 'The connection to Stripe: cards, transfers, fees and disputes',
      'commission-payouts': 'The seller ledger, commission and payouts',
      wallet: 'Store credit of buyers',
    },
  },
  {
    title: 'Growth and loyalty',
    icon: 'star',
    modules: {
      promotions: 'Discounts, coupons and the referral of friends',
      marketing: 'Campaigns, occasions and the referral of sellers',
      loyalty: 'Points and rewards',
      engagement: 'Followed stores, viewed products, and counts of what buyers see and click',
      reviews: 'Reviews and ratings, and their checking',
    },
  },
  {
    title: 'Site and content',
    icon: 'globe',
    modules: {
      storefront: 'Menus, pages, slider, showcases, popups and SEO of the buyer site',
      blog: 'Posts of Mondapac and of sellers',
      legal: 'Legal pages, their versions and the consent to them',
      languages: 'Languages of a Market and the translation of texts',
      assistant: 'The AI assistants for buyers and sellers',
    },
  },
  {
    title: 'Operations',
    icon: 'sliders',
    modules: {
      notifications: 'Email, push and notices in the panels, and the texts of emails',
      'system-requests': 'Requests of sellers that an admin answers',
      dashboard: 'The home page of both panels: what waits for an answer',
      reporting: 'Daily numbers behind Analytics',
      settings: 'Settings of a Market that an admin can change',
      lists: 'Saved filters and column choices of long lists',
    },
  },
];

export const moduleNames = () =>
  readdirSync(MODULES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

/** What is wrong between the hand-made areas and the modules of the code. */
export function areaProblems(modules = moduleNames(), areas = AREAS) {
  const placed = areas.flatMap((area) => Object.keys(area.modules));
  return [
    ...modules.filter((name) => !placed.includes(name)).map((name) => `${name} is in no area`),
    ...placed.filter((name) => !modules.includes(name)).map((name) => `${name} is no module`),
    ...placed.filter((name, at) => placed.indexOf(name) !== at).map((name) => `${name} is twice`),
  ];
}

const codeOf = (name) =>
  walk(join(MODULES, name))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .map((file) => readFileSync(file, 'utf8'));

/** @returns {Map<string, string[]>} for each module, the modules it calls */
export function moduleUses() {
  const names = new Set(moduleNames());
  return new Map(
    [...names].map((name) => {
      const uses = new Set();
      for (const text of codeOf(name))
        for (const [, other] of text.matchAll(/from '(?:\.\.\/)+([a-z-]+)(?:\/index)?'/g))
          if (other !== name && names.has(other)) uses.add(other);
      return [name, [...uses].sort()];
    }),
  );
}

/** `SellerOrderReadyEvent` as words: "seller order ready". */
export const eventWords = (name) =>
  name
    .replace(/Event$/, '')
    .replace(/V\d+$/, '')
    .replace(/(?<!^)([A-Z])/g, ' $1')
    .toLowerCase();

/**
 * The names of the events of a module, from the texts of its files: `export const OrderPaid =
 * defineEvent({`, and the second name of `export { StoreFollowedEvent as StoreFollowed }`.
 */
export function eventsIn(texts) {
  const names = texts.flatMap((text) =>
    [...text.matchAll(/export const (\w+) = (?:define|account)Event\w*\(/g)].map(
      ([, name]) => name,
    ),
  );
  const others = texts.flatMap((text) =>
    [...text.matchAll(/\b(\w+) as (\w+)/g)]
      .filter(([, name]) => names.includes(name))
      .map(([, , other]) => other),
  );
  return [...new Set([...names, ...others])];
}

/**
 * The events a subscriptions file listens to. An event can be the `event` of a subscription, an
 * argument of a helper or a value in a list, so every event that the code below the imports names
 * counts.
 * @param {string[]} events the names of all events
 */
export function subscriptionsIn(text, events) {
  const heard = new Set();
  const code = text.replaceAll(/import [^;]*;/g, '').replaceAll(/\/\*[^]*?\*\/|\/\/.*/g, '');
  for (const [, names] of text.matchAll(/import \{([^}]*)\} from/g)) {
    for (const one of names.split(',')) {
      const [name, local = name] = one.trim().split(' as ');
      if (events.includes(name) && new RegExp(`\\b${local}\\b`).test(code)) heard.add(name);
    }
  }
  return [...heard].sort();
}

/** Publisher -> its events that somebody hears -> the modules that listen. */
export function eventMap() {
  const map = new Map();
  const publisher = new Map(
    moduleNames().flatMap((name) => eventsIn([...codeOf(name)]).map((event) => [event, name])),
  );
  const all = [...publisher.keys()];
  for (const name of moduleNames()) {
    const folder = join(MODULES, name, 'presentation/subscribers');
    if (!existsSync(folder)) continue;
    for (const file of walk(folder)) {
      if (!file.endsWith('.subscriptions.ts')) continue;
      for (const event of subscriptionsIn(readFileSync(file, 'utf8'), all)) {
        const from = publisher.get(event);
        // Two versions of one event are one line.
        const words = eventWords(event);
        const events = map.get(from) ?? map.set(from, new Map()).get(from);
        (events.get(words) ?? events.set(words, new Set()).get(words)).add(name);
      }
    }
  }
  return [...map]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([from, events]) => ({
      from,
      events: [...events]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([event, listeners]) => ({ event, to: [...listeners].sort() })),
    }));
}

export function architectureFacts() {
  const problems = areaProblems();
  if (problems.length > 0) {
    throw new Error(
      `Correct AREAS in apps/docs/scripts/lib/architecture.mjs: ${problems.join('; ')}`,
    );
  }
  const uses = moduleUses();
  return {
    modules: Object.fromEntries(
      [...uses].map(([name, list]) => [
        name,
        { uses: list, usedBy: [...uses].filter(([, l]) => l.includes(name)).map(([n]) => n) },
      ]),
    ),
    areas: AREAS.map(({ title, icon, modules }) => ({
      title,
      icon,
      modules: Object.entries(modules).map(([name, text]) => ({ name, text })),
    })),
    events: eventMap(),
  };
}
