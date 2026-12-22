import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { HomeSections } from '../../src/home/home-sections.tsx';
import type { LayoutSection } from '../../src/storefront/page-layout.ts';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import type { HomeSection } from '../../src/storefront/types.ts';

// Page editor phase 0, PR 0.1, screenshots (not part of CI): `?s=home` the benefits strip (four
// items, one with a long text) and the text modules, `?s=brand` a brand header with a logo and a
// long name, `?s=plain` the same without a logo, `?s=landing` a landing page with questions.
// `&dir=rtl` draws the same in Persian.
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'home';
const rtl = q.get('dir') === 'rtl';
document.documentElement.dir = rtl ? 'rtl' : 'ltr';
document.documentElement.lang = rtl ? 'fa' : 'en';

const say = (en: string, fa: string) => (rtl ? fa : en);
const paragraph = (text: string) => ({ type: 'paragraph' as const, spans: [{ text }] });

const strip: HomeSection = {
  kind: 'strip',
  items: [
    { icon: 'delivery' },
    {
      icon: 'tax',
      text: say(
        'Every price you see includes GST, always',
        'همهٔ قیمت‌ها با مالیات نمایش داده می‌شود',
      ),
    },
    { icon: 'certified', href: '/help/certificates' },
    {
      icon: 'local',
      text: say(
        'Local stores near you, many of them family run for more than thirty years',
        'فروشگاه‌های محلی نزدیک شما، بسیاری از آن‌ها بیش از سی سال سابقه دارند',
      ),
    },
  ],
};
const text: HomeSection = {
  kind: 'text',
  section: {
    kind: 'text',
    id: 't1',
    blocks: [
      { type: 'heading', level: 2, text: say('Ramadan opening hours', 'ساعت کاری ماه رمضان') },
      paragraph(
        say(
          'Our sellers prepare fresh orders until 4 pm. Orders placed after that are packed the next morning.',
          'فروشندگان ما سفارش‌های تازه را تا ساعت ۱۶ آماده می‌کنند. سفارش‌های بعد از آن صبح روز بعد بسته‌بندی می‌شود.',
        ),
      ),
    ],
  },
};
const imageText: HomeSection = {
  kind: 'text',
  section: {
    kind: 'image-text',
    id: 'i1',
    heading: say('Baked every morning', 'هر صبح پخته می‌شود'),
    body: [
      {
        text: say(
          'Stone-baked bread from our partner bakeries.',
          'نان سنگکی از نانوایی‌های همکار ما.',
        ),
      },
    ],
    image: { src: '/placeholders/bread.jpg', alt: say('Bread', 'نان') },
    imageSide: 'start',
  },
};
const brand = (long: boolean, logo: boolean): HomeSection => ({
  kind: 'brand',
  header: {
    name: long
      ? say(
          'Sunrise Family Bakery and Pastry House of Western Sydney',
          'نانوایی و شیرینی‌پزی خانوادگی سان‌رایز غرب سیدنی',
        )
      : say('Sunrise Bakery', 'نانوایی سان‌رایز'),
    description: say('Fresh bread and pastries since 1990.', 'نان و شیرینی تازه از سال ۱۹۹۰.'),
    ...(logo
      ? { logo: { src: '/placeholders/bread.jpg', alt: say('Sunrise logo', 'نشان سان‌رایز') } }
      : {}),
  },
});
const faq: HomeSection = {
  kind: 'faq',
  faq: {
    items: [
      {
        question: say('When do orders arrive?', 'سفارش‌ها کی می‌رسد؟'),
        answer: [
          {
            text: say('Within two days of the seller packing them.', 'ظرف دو روز پس از بسته‌بندی.'),
          },
        ],
      },
      {
        question: say('Can I return fresh food?', 'آیا غذای تازه قابل بازگشت است؟'),
        answer: [
          {
            text: say('Contact the seller within 24 hours.', 'ظرف ۲۴ ساعت با فروشنده تماس بگیرید.'),
          },
        ],
      },
    ],
  },
};

const tile = (title: string, key: string | null, tone: 'tint' | 'brand' = 'tint') => ({
  title,
  href: '/offers',
  tone,
  ...(key === null ? {} : { picture: { src: `/placeholders/${key}.jpg`, alt: '' } }),
});
const tilesRow: HomeSection = {
  kind: 'tiles',
  view: 'row',
  tiles: [
    tile('Fresh fruit', 'apple'),
    tile('Bakery', 'bread'),
    tile('Dairy', 'cheese'),
    tile('Poultry', 'chicken'),
    tile('Offers', null, 'brand'),
    tile('New', null),
  ],
};
const tilesGrid: HomeSection = { ...tilesRow, view: 'grid', tiles: tilesRow.tiles.slice(0, 4) };

const sections: Record<string, HomeSection[]> = {
  tiles: [tilesRow, tilesGrid],
  home: [strip, text, imageText],
  brand: [brand(true, true), strip, imageText],
  plain: [brand(false, false), text],
  landing: [text, strip, faq],
};

// Page editor 2.2: `?s=layout` sections and columns (two thirds and one third, a tinted titled
// section with See all, three columns), `?s=swipe` a swiping section on a phone.
const placed = (section: HomeSection, placement: string): HomeSection => ({
  ...section,
  placement,
});
const sec = (id: string, over: Partial<LayoutSection>): LayoutSection => ({
  id,
  preset: 'one',
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  columns: [[]],
  ...over,
});
const layoutSections: HomeSection[] = [
  placed(text, 'a'),
  placed(imageText, 'b'),
  placed(strip, 'c'),
  placed(faq, 'd'),
  placed(text, 'e'),
  placed(text, 'f'),
  placed(text, 'g'),
];
const layouts: Record<string, LayoutSection[]> = {
  layout: [
    sec('s1', {
      preset: 'two-thirds-one-third',
      columns: [['b'], ['a']],
    }),
    sec('s2', {
      title: say('Why shop here', 'چرا از اینجا بخرید'),
      seeAll: '/about',
      background: 'tint',
      columns: [['c']],
    }),
    sec('s3', { preset: 'thirds', columns: [['e'], ['f'], ['g']] }),
    sec('s4', { width: 'narrow', columns: [['d']] }),
  ],
  swipe: [
    sec('s1', {
      title: say('Fresh this week', 'تازه‌های این هفته'),
      preset: 'thirds',
      onPhones: 'swipe',
      columns: [['e'], ['f'], ['g']],
    }),
  ],
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={rtl ? 'fa' : 'en'} messages={messages}>
    <StoreProvider
      cartSource={SAMPLE_CART_SOURCE}
      initialLiveCart={null}
      photoBase={null}
      departments={{}}
      initialDeliverTo={null}
      deliverGuess={null}
      live={false}
    >
      <div className="page">
        <HomeSections
          sections={layouts[s] === undefined ? (sections[s] ?? sections.home!) : layoutSections}
          layout={layouts[s]}
          categories={[]}
          sellers={[]}
          heading={say('Eid sale', 'حراج عید')}
        />
      </div>
    </StoreProvider>
  </NextIntlClientProvider>,
);
