import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { HomeSections } from '../../src/home/home-sections.tsx';
import { intlLocale } from '../../src/i18n/locale.ts';
import { planProgramsOf, planSectionOf } from '../../src/storefront/plan-source.ts';

// Membership build PR 1.5, screenshots (not part of CI): `?s=seller` cards and comparison of a seller
// program, `?s=buyer` the same of a buyer program with a pass, `?s=calculator` the seller calculator
// with a commission on every plan (none is in force today). `&dir=rtl` Persian, `&dir=ar` Arabic: the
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
        audience: s === 'buyer' ? 'buyer' : 'seller',
        plans: s === 'buyer' ? buyer : seller,
      },
    ],
  },
});
const config = { programId: PROGRAM, featuredPlanId: 'b', start: 5000, max: 40000 };
const sections = (
  s === 'calculator' ? ['plan-calculator', 'plan-cards'] : ['plan-cards', 'plan-comparison']
).flatMap((module) => planSectionOf(module, config, programs) ?? []);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={intlLocale(locale)} messages={messages}>
    <main className="main">
      <HomeSections
        sections={sections}
        categories={[]}
        sellers={[]}
        heading={
          s === 'buyer' ? 'Buyer club' : say('Seller plans', 'پلن‌های فروشنده', 'خطط البائعين')
        }
      />
    </main>
  </NextIntlClientProvider>,
);
