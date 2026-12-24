import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { HomeSections } from '../../src/home/home-sections.tsx';
import { intlLocale } from '../../src/i18n/locale.ts';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { planProgramsOf, planSectionOf } from '../../src/storefront/plan-source.ts';

// Membership build PR 1.5, screenshots (not part of CI): `?s=seller` cards and comparison of a seller
// program, `?s=buyer` the same of a buyer program with a pass, `?s=calculator` the seller calculator
// with a commission on every plan (none is in force today), `?s=member`, `out` and `unknown` My
// membership of a signed-in buyer, a signed-out one and a level that could not be read, over the cards. `&dir=rtl` Persian, `&dir=ar` Arabic: the
// names are translated, the site's own words come from the API's catalogue and stay English here.
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'seller';
const dir = q.get('dir') ?? 'ltr';
const locale = dir === 'rtl' ? 'fa' : dir === 'ar' ? 'ar' : 'en';
document.documentElement.dir = dir === 'ltr' ? 'ltr' : 'rtl';
document.documentElement.lang = locale;
const say = (en: string, fa: string, ar: string) =>
  locale === 'fa' ? fa : locale === 'ar' ? ar : en;

const PROGRAM = 'program';
const mine = ['member', 'out', 'unknown'].includes(s);
if (mine) {
  const level = (key: string, en: string, fa: string, ar: string) => ({
    key,
    names: { en, fa, ar },
    tone: key,
  });
  const silver = level('silver', 'Silver', 'نقره‌ای', 'الفضي');
  const gold = level('gold', 'Gold', 'طلایی', 'الذهبي');
  const piece = (kind: string, have: string, need: string) => ({
    kind,
    verdict: 'not-met',
    have,
    need,
    days: 90,
    minOrder: kind === 'orders' ? '3000' : null,
  });
  const club = {
    currency: 'AUD',
    plan: silver,
    lastDay: '2027-03-14',
    endsSoon: false,
    movedDownFrom: null,
    next: {
      plan: gold,
      conditions: {
        mode: 'any',
        items: [piece('spend', '31800', '50000'), piece('orders', '6', '10')],
      },
    },
    keep: null,
    planSpend: '25000',
    benefits: [],
  };
  const session = { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'c' };
  const answer = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  window.fetch = (input) => {
    const path = input instanceof Request ? input.url : input.toString();
    if (path.endsWith('identity/customer/session')) {
      return s === 'out' ? answer(401, {}) : answer(200, session);
    }
    if (path.endsWith('customers/me/addresses')) return answer(200, { addresses: [], limit: 10 });
    if (path.endsWith('memberships/me/club')) {
      return answer(200, s === 'member' ? { state: 'known', club } : { state: 'unknown' });
    }
    return answer(404, {});
  };
}
const offer = (kind: string, amount: string, months: number, trialDays = 0) => ({
  kind,
  price: { amount, currency: 'AUD' },
  months,
  trialDays,
});
const photo = (cutoutMode: string, cutoutsPerMonth: number) => ({
  key: 'catalog.photo-studio',
  value: { cutoutMode, cutoutsPerMonth },
});
const assistant = (messagesPerMonth: number, features: string[]) => ({
  key: 'assistant.seller',
  value: { messagesPerMonth, filesPerMonth: 20, rowsPerFile: 500, features },
});
const rate = (rateBps: number) =>
  s === 'calculator' ? [{ key: 'commission.rate', value: { rateBps } }] : [];
const plan = (id: string, name: string, tone: string, over: object) => ({
  id,
  name,
  tone,
  description: null,
  isDefault: false,
  offers: [],
  benefits: [],
  ...over,
});
const seller = [
  plan('a', say('Starter', 'شروع', 'البداية'), 'neutral', {
    isDefault: true,
    description: say('For a new store', 'برای فروشگاه تازه', 'لمتجر جديد'),
    benefits: [...rate(1800), photo('manual', 20)],
  }),
  plan('b', say('Pro', 'حرفه‌ای', 'المحترف'), 'brand', {
    description: say('For a growing store', 'برای فروشگاه در حال رشد', 'لمتجر ينمو'),
    offers: [offer('fee', '3900', 1, 30)],
    benefits: [...rate(1650), photo('automatic', 300), assistant(300, ['price-list', 'today'])],
  }),
  plan('c', say('Business', 'کسب‌وکار', 'الأعمال'), 'gold', {
    offers: [offer('fee', '14900', 1)],
    benefits: [
      ...rate(1500),
      photo('automatic', 1500),
      assistant(1500, ['price-list', 'bulk-edit', 'today', 'photo-pdf']),
    ],
  }),
];
const aud = (amount: string) => ({ amount, currency: 'AUD' });
const level = (spend: string, count: number) => ({
  mode: 'any',
  items: [
    { key: 'orders.spend', value: { amount: aud(spend), days: 90 } },
    { key: 'orders.count', value: { count, days: 90, minOrder: aud('3000') } },
  ],
});
const buyer = [
  plan('a', 'Bronze', 'bronze', { isDefault: true }),
  plan('b', 'Silver', 'silver', { entry: level('25000', 5) }),
  plan('c', 'Gold', 'gold', {
    offers: [offer('pass', '9900', 12)],
    entry: level('50000', 10),
    stay: { mode: 'all', items: level('50000', 5).items.slice(1) },
  }),
];
const programs = planProgramsOf({
  page: {
    programs: [
      {
        id: PROGRAM,
        audience: s === 'buyer' || mine ? 'buyer' : 'seller',
        plans: s === 'buyer' || mine ? buyer : seller,
      },
    ],
  },
});
const config = {
  programId: PROGRAM,
  featuredPlanId: 'b',
  start: 5000,
  max: 40000,
  signedOutText: say(
    'Sign in or create an account to see your level.',
    'وارد شوید یا حساب بسازید تا سطح خود را ببینید.',
    'سجّل الدخول أو أنشئ حسابًا لترى مستواك.',
  ),
  signedInText: say(
    'Your level and what brings you to the next one.',
    'سطح شما و راه رسیدن به سطح بعد.',
    'مستواك وما يوصلك إلى المستوى التالي.',
  ),
};
const sections = (
  mine
    ? ['my-membership', 'plan-cards']
    : s === 'calculator'
      ? ['plan-calculator', 'plan-cards']
      : ['plan-cards', 'plan-comparison']
).flatMap((module) => planSectionOf(module, config, programs) ?? []);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={intlLocale(locale)} messages={messages}>
    <StoreProvider live={mine} initialLiveCart={null}>
      <main className="main">
        <HomeSections
          sections={sections}
          categories={[]}
          sellers={[]}
          heading={
            s === 'buyer' || mine
              ? say('Buyer club', 'باشگاه خریداران', 'نادي المشترين')
              : say('Seller plans', 'پلن‌های فروشنده', 'خطط البائعين')
          }
        />
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);
