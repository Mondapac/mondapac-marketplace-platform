import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CardsSlider } from '../../src/slider/cards-slider.tsx';
import { HeroSlider } from '../../src/slider/hero-slider.tsx';
import type { SliderSlide, SliderView } from '../../src/storefront/types.ts';

// The slider module's views, screenshots (not part of CI). Hero: `?s=over`, `beside`, `beside-end`,
// `only`, `plain`, `titles`, `counter`, `column`, `broken`. Peek (PR 2.1): `peek`, `peek-column`.
// Cards (PR 2.1): `cards`, `cards-portrait`, `cards-round`, `cards-column`. `&dir=rtl` draws the
// same in Persian.
const q = new URLSearchParams(location.search);
const rtl = q.get('dir') === 'rtl';
document.documentElement.dir = rtl ? 'rtl' : 'ltr';
document.documentElement.lang = rtl ? 'fa' : 'en';
// The site's own fonts come from next/font, which this page has not.
for (const font of ['--sf-font-head', '--sf-font-body'])
  document.documentElement.style.setProperty(
    font,
    'Vazirmatn, "Liberation Sans", Arial, sans-serif',
  );
const say = (en: string, fa: string) => (rtl ? fa : en);

/** A bright drawn table of fruit: the hardest ground for white text. */
const art = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 480" width="1200" height="480"><rect width="1200" height="480" fill="#fbf3df"/><rect y="330" width="1200" height="150" fill="#e7c58d"/>${Array.from(
    { length: 16 },
    (_, i) =>
      `<circle cx="${40 + i * 78}" cy="${280 + (i % 3) * 32}" r="${48 + (i % 4) * 9}" fill="${['#d9482b', '#f0a22e', '#5f9a3c', '#8d2f4f'][i % 4]}"/>`,
  ).join('')}</svg>`,
)}`;
const picture = { src: art, alt: say('A table of fruit', 'یک میز میوه') };

const over: SliderSlide = {
  id: 'over',
  style: 'over',
  textSide: 'start',
  background: 'dark',
  picture,
  label: say('Weekend barbecue', 'کباب آخر هفته'),
  headline: say('Lamb and beef, ready for the grill', 'بره و گوساله، آمادهٔ کباب'),
  text: say(
    'From butchers near you, delivered on Saturday.',
    'از قصابی‌های نزدیک شما، تحویل روز شنبه.',
  ),
  buttonLabel: say('Shop barbecue', 'خرید کباب'),
  href: '/offers',
  sponsored: false,
};
const beside: SliderSlide = {
  ...over,
  id: 'beside',
  style: 'beside',
  background: 'soft',
  headline: say('Fill the spice drawer', 'کشوی ادویه را پر کنید'),
  text: say('Whole and ground, from small importers.', 'درسته و آسیاب‌شده، از واردکنندگان کوچک.'),
  sponsored: true,
};
const plain: SliderSlide = {
  id: 'plain',
  style: 'beside',
  textSide: 'center',
  background: 'brand',
  headline: say('Free delivery this Friday', 'ارسال رایگان این جمعه'),
  text: say('On every order over $60.', 'برای سفارش‌های بالای ۶۰ دلار.'),
  sponsored: false,
};
const only: SliderSlide = {
  id: 'only',
  style: 'picture-only',
  textSide: 'start',
  background: 'plain',
  picture,
  href: '/offers',
  sponsored: true,
};
const view = (slides: readonly SliderSlide[], part: Partial<SliderView> = {}): SliderView => ({
  id: 's',
  view: 'hero',
  height: 'medium',
  cardsPerView: 4,
  cardShape: 'square',
  indicator: 'dots',
  autoplay: 'desktop',
  seconds: 10,
  slides,
  ...part,
});
const broken = { ...picture, src: '/missing.jpg' };
// Offer lines (slider PR 1.5): a special with its was price, and a reward with several conditions.
const aud = (amount: number) => ({ amount, currency: 'AUD' });
const special: SliderSlide = {
  ...over,
  id: 'special',
  headline: say('Medjool dates, fresh in', 'خرمای مجول، تازه رسید'),
  offer: {
    kind: 'price',
    price: aud(1250),
    was: aud(1590),
    from: true,
    endsAt: '2026-12-31T14:00:00Z',
    timeZone: 'Australia/Brisbane',
  },
};
const reward: SliderSlide = {
  ...beside,
  id: 'reward',
  headline: say('Summer on us', 'تابستان با ما'),
  offer: {
    kind: 'reward',
    reward: { kind: 'percent', bps: 1000 },
    cap: aud(2000),
    minSpend: aud(5000),
    audience: 'returning',
    returningMinDays: 60,
    oncePerCustomer: true,
    limitedAreas: true,
    limitedItems: false,
    endsAt: '2027-01-05T14:00:00Z',
    timeZone: 'Australia/Brisbane',
  },
};

/** A plain drawn picture of one colour family for a card. */
const cardArt = (ground: string, fruit: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600"><rect width="600" height="600" fill="${ground}"/><circle cx="210" cy="330" r="120" fill="${fruit}"/><circle cx="390" cy="300" r="90" fill="${fruit}" opacity=".75"/><rect y="460" width="600" height="140" fill="#00000014"/></svg>`,
  )}`;
const card = (
  n: number,
  en: string,
  fa: string,
  bodyEn: string,
  bodyFa: string,
  colours: [string, string],
  more: Partial<SliderSlide> = {},
): SliderSlide => ({
  id: `card-${n}`,
  style: 'beside',
  textSide: 'start',
  background: 'soft',
  picture: { src: cardArt(...colours), alt: '' },
  headline: say(en, fa),
  text: say(bodyEn, bodyFa),
  href: '/offers',
  sponsored: false,
  ...more,
});
/** The same card with no picture at all. */
const withoutPicture = (slide: SliderSlide): SliderSlide =>
  Object.fromEntries(Object.entries(slide).filter(([key]) => key !== 'picture')) as SliderSlide;

const cards = [
  card(1, 'Salads and sides', 'سالاد و پیش‌غذا', '20 minutes or less', '۲۰ دقیقه یا کمتر', [
    '#eef6e8',
    '#5f9a3c',
  ]),
  card(
    2,
    'Bread and dates',
    'نان و خرما',
    'Baked this morning',
    'پخت امروز صبح',
    ['#fbf0dc', '#b66d2a'],
    { sponsored: true },
  ),
  card(3, 'Slow roasts', 'کباب‌های آرام‌پز', 'For the whole table', 'برای همهٔ سفره', [
    '#f9e4df',
    '#a8322b',
  ]),
  card(4, 'Breakfast fridge', 'یخچال صبحانه', 'Milk, cheese, yoghurt', 'شیر، پنیر، ماست', [
    '#e6f0f7',
    '#3d79a8',
  ]),
  card(5, 'Spice basics', 'ادویه‌های پایه', 'Start with six', 'با شش ادویه شروع کنید', [
    '#fdf1d8',
    '#d98f1e',
  ]),
  card(
    6,
    'Date Fest: boxes from $12',
    'جشن خرما: جعبه از ۱۲ دلار',
    '',
    '',
    ['#3b2a20', '#e0a548'],
    {
      style: 'picture-only',
      picture: {
        src: cardArt('#3b2a20', '#e0a548'),
        alt: say('Date Fest: date boxes from $12', 'جشن خرما: جعبهٔ خرما از ۱۲ دلار'),
      },
    },
  ),
  // No picture: the card keeps its colour and its words.
  withoutPicture(
    card(7, 'Fruit boxes', 'جعبهٔ میوه', 'Family size', 'اندازهٔ خانواده', ['#eef6e8', '#d9482b']),
  ),
];
const row = (part: Partial<SliderView>): SliderView => ({
  ...view(cards, { view: 'cards', autoplay: 'off' }),
  heading: { title: say('Cook something this week', 'این هفته چه بپزیم'), href: '/offers' },
  ...part,
});
const peek = view([beside, over, plain], {
  view: 'peek',
  autoplay: 'off',
  heading: { title: say('Stores to try', 'فروشگاه‌هایی برای امتحان'), href: '/sellers' },
});

/**
 * Slider 2.2: a wide picture whose subject (the jars) stands at the right edge, and a tall phone
 * picture whose subject is low. With the point on the subject, every frame keeps it in view.
 */
const edgeArt = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 600" width="1600" height="600"><rect width="1600" height="600" fill="#e9efe4"/><rect y="430" width="1600" height="170" fill="#c7a77a"/>${Array.from(
    { length: 4 },
    (_, i) =>
      `<rect x="${1250 + i * 80}" y="${250 + (i % 2) * 40}" width="66" height="${180 - (i % 2) * 40}" rx="14" fill="${['#b5452c', '#d98d2b', '#3f7d3a', '#7a2f52'][i]}"/><rect x="${1250 + i * 80}" y="${236 + (i % 2) * 40}" width="66" height="22" rx="6" fill="#4a3b2b"/>`,
  ).join(
    '',
  )}<circle cx="1380" cy="330" r="170" fill="none" stroke="#ffffff" stroke-width="6" stroke-dasharray="14 10"/></svg>`,
)}`;
const tallArt = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" width="800" height="1000"><rect width="800" height="1000" fill="#f4e6d2"/><rect y="760" width="800" height="240" fill="#c7a77a"/>${Array.from(
    { length: 4 },
    (_, i) =>
      `<rect x="${150 + i * 130}" y="${560 + (i % 2) * 50}" width="100" height="${220 - (i % 2) * 50}" rx="18" fill="${['#b5452c', '#d98d2b', '#3f7d3a', '#7a2f52'][i]}"/>`,
  ).join(
    '',
  )}<text x="400" y="200" font-size="64" text-anchor="middle" fill="#7a2f52" font-family="sans-serif">PHONE</text></svg>`,
)}`;
const edgePicture = { src: edgeArt, alt: say('Jars of pickles', 'شیشه‌های ترشی') };
const focusOver: SliderSlide = {
  ...over,
  id: 'focus',
  picture: edgePicture,
  focus: { x: 86, y: 55 },
};
const focusBeside: SliderSlide = {
  ...beside,
  id: 'focus-b',
  picture: edgePicture,
  focus: { x: 86, y: 55 },
};
const withPhone: SliderSlide = {
  ...focusOver,
  id: 'focus-p',
  picture: { ...edgePicture, phone: { src: tallArt, alt: edgePicture.alt } },
  phoneFocus: { x: 50, y: 70 },
};

const sliders: Record<string, SliderView> = {
  over: view([over, beside, plain, only]),
  beside: view([beside, over, plain]),
  'beside-end': view([{ ...beside, textSide: 'end', background: 'plain' }, over]),
  only: view([only, over]),
  plain: view([plain, over]),
  titles: view([over, beside, plain, only], { indicator: 'titles', height: 'high' }),
  counter: view([{ ...over, textSide: 'end' }, beside], { indicator: 'counter', height: 'low' }),
  column: view([beside, over]),
  broken: view([{ ...over, picture: broken }, beside]),
  peek,
  'peek-column': peek,
  cards: row({}),
  'cards-portrait': row({ cardShape: 'portrait', cardsPerView: 5 }),
  'cards-round': row({ cardShape: 'round', cardsPerView: 6, heading: { href: '/offers' } }),
  'cards-column': row({ cardsPerView: 3 }),
  'offer-over': view([special, reward]),
  'offer-beside': view([reward, special]),
  'focus-over': view([focusOver, beside]),
  'focus-beside': view([focusBeside, over]),
  'focus-phone': view([withPhone, beside]),
  'focus-cards': row({
    slides: [{ ...cards[0]!, picture: edgePicture, focus: { x: 86, y: 55 } }, ...cards.slice(1)],
  }),
};
const s = q.get('s') ?? 'over';

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={rtl ? 'fa' : 'en'} messages={messages} timeZone="UTC">
    <main className="main" style={{ maxWidth: 1240, margin: 'auto' }}>
      <div style={s.endsWith('column') ? { maxWidth: 480 } : {}}>
        {sliders[s]?.view === 'cards' ? (
          <CardsSlider slider={sliders[s]} />
        ) : (
          <HeroSlider slider={sliders[s] ?? sliders.over!} first />
        )}
      </div>
    </main>
  </NextIntlClientProvider>,
);
