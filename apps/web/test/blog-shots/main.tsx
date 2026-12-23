import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import '../../src/blog/blog.css';
import {
  BlogCategoryPage,
  BlogEvents,
  BlogIndex,
  BlogTagPage,
} from '../../src/blog/blog-lists.tsx';
import { blogImageBuilder, type BlogCard, type BlogPost } from '../../src/blog/blog-model.ts';
import { BlogPostPage } from '../../src/blog/post-page.tsx';
import { FromTheBlogView } from '../../src/blog/from-the-blog-view.tsx';
import { BrandPage } from '../../src/brands/brand-page.tsx';
import { sampleBrandPage } from '../../src/storefront/sample-brands.ts';
import { PreviewBar } from '../../src/blog-preview/preview-bar.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import type { ShelfCard } from '../../src/storefront/types.ts';

// The blog pages of the buyer site (blog upgrade PR 4.3) with sample posts, for screenshots (not
// part of CI). `?s=` index | post | event | category | tag | empty | events-empty | from (a brand
// page with "From the blog" under it, PR 4.6); `&dir=rtl`
// draws the page right to left with a Persian post. Pictures come from this page's origin (run.mjs
// draws them).
const query = new URLSearchParams(location.search);
const s = query.get('s') ?? 'index';
const rtl = query.get('dir') === 'rtl';
if (rtl) {
  document.documentElement.dir = 'rtl';
  document.documentElement.lang = 'fa';
}
const images = blogImageBuilder(location.origin, 'AU');
const ID = (n: number) => `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
const recipes = { id: ID(2), slug: 'recipes', name: 'Recipes' };
const card = (n: number, over: Partial<BlogCard> = {}): BlogCard => ({
  id: ID(n),
  kind: 'product',
  slug: `post-${n}`,
  title: `Post ${n}`,
  excerpt: '',
  cover: { imageId: ID(900 + n), alt: '' },
  category: recipes,
  tags: [],
  author: 'Mondapac team',
  fromSeller: false,
  featured: false,
  publishedAt: '2026-12-21T08:00:00.000Z',
  ...over,
});
const EVENT = {
  startsAt: '2027-03-07T08:00:00Z',
  endsAt: '2027-03-07T13:00:00Z',
  timeZone: 'Australia/Brisbane',
  attendance: 'offline' as const,
  venueName: 'Sunnybank Plaza car park',
  address: 'Sunnybank, QLD',
  registrationUrl: 'https://tickets.example/night-market',
  status: 'postponed' as const,
  statusMessage: 'Postponed. New date to follow.',
};
const posts: BlogCard[] = [
  card(1, {
    featured: true,
    title: rtl ? 'شانهٔ برهٔ آهسته‌پز برای عید' : 'Slow-roast lamb shoulder for Eid',
    excerpt: rtl
      ? 'کبابی پنج‌ساعته که منتظر شما می‌ماند، با پلوی زعفرانی و آنچه باید تا پنجشنبه سفارش دهید.'
      : 'A five-hour roast that waits for you, with saffron rice and what to order by Thursday.',
    tags: [{ id: ID(3), slug: 'eid', name: 'Eid' }],
  }),
  card(2, {
    title: 'Meet the family behind Saffron & Co',
    category: { id: ID(4), slug: 'seller-stories', name: 'Seller stories' },
    fromSeller: true,
    author: undefined,
    excerpt: 'Three generations, one spice mill in Logan.',
  }),
  card(3, {
    kind: 'news',
    title: 'Same-day delivery now reaches Logan',
    category: { id: ID(5), slug: 'news', name: 'News' },
    excerpt: 'Order by 11 am for delivery the same afternoon.',
  }),
  card(4, {
    title: 'Weeknight pantry staples',
    cover: undefined,
    excerpt: 'Ten things that make dinner in 20 minutes.',
  }),
  card(6, {
    title: 'Ramadan sweets to order early',
    excerpt: 'Zoolbia, bamieh and baklava from local bakers.',
  }),
];
const chips = [
  { ...recipes, posts: 24 },
  { id: ID(4), slug: 'seller-stories', name: 'Seller stories', posts: 12 },
  { id: ID(5), slug: 'news', name: 'News', posts: 18 },
];
const upcoming = [
  card(7, {
    kind: 'event',
    title: 'Ramadan night market, Sunnybank',
    category: undefined,
    event: EVENT,
  }),
  card(8, {
    kind: 'event',
    title: 'Tea tasting with Saffron & Co',
    category: undefined,
    event: {
      ...EVENT,
      startsAt: '2027-01-16T00:00:00Z',
      endsAt: '2027-01-16T02:00:00Z',
      status: 'scheduled' as const,
      statusMessage: undefined,
    },
  }),
];
const product = (n: number, name: string, amount: number, choose = false): ShelfCard => ({
  id: ID(300 + n),
  name,
  sellerName: n === 2 ? 'Golden Oven' : 'Hilal Butchers',
  category: n === 2 ? 'bakery' : n === 3 ? 'spices' : 'meat',
  price: { amount, currency: 'AUD' },
  certifications: [],
  ...(choose ? { priceFrom: true } : {}),
});
const products = new Map<string, ShelfCard>([
  [ID(301), product(1, 'Lamb shoulder, bone in', 1890)],
  [ID(302), product(2, 'Sangak bread', 450)],
  [ID(303), product(3, 'Saffron 1 g', 900, true)],
]);
const post: BlogPost = {
  ...posts[0]!,
  featured: false,
  cover: { imageId: ID(901), alt: 'Lamb shoulder on a tray with saffron rice' },
  tags: [
    { id: ID(3), slug: 'eid', name: 'Eid' },
    { id: ID(10), slug: 'lamb', name: 'Lamb' },
    { id: ID(11), slug: 'saffron', name: 'Saffron' },
  ],
  category: { id: ID(12), slug: 'ramadan', name: 'Ramadan' },
  body: rtl
    ? [
        {
          type: 'paragraph',
          text: 'ناهار عید غذایی است که همه به یاد می‌مانند. این شانه ساعت نه به فر می‌رود و وقتی مهمان‌ها برسند آماده است.',
        },
        { type: 'heading', level: 2, text: 'چه سفارش دهیم' },
        { type: 'product_cards', productIds: [ID(301), ID(302), ID(303)] },
        { type: 'tip', text: 'زود سفارش دهید. بیشتر قصاب‌ها دو روز پیش از عید سفارش نمی‌گیرند.' },
      ]
    : [
        {
          type: 'paragraph',
          text: 'Eid lunch is the one meal everyone remembers. This shoulder goes in at nine and is ready when the guests are.',
        },
        { type: 'heading', level: 2, text: 'What to order' },
        { type: 'product_cards', productIds: [ID(301), ID(302), ID(303)] },
        {
          type: 'list',
          ordered: true,
          items: [
            'Rub the lamb the night before.',
            'Roast low for five hours.',
            'Rest for twenty minutes, then carve.',
          ],
        },
        {
          type: 'image',
          imageId: ID(950),
          alt: 'Saffron rice in a bowl',
          caption: 'Saffron rice, ready in 40 minutes.',
        },
        { type: 'quote', text: 'Worth every minute of the wait.', attribution: 'Sam, Sunnybank' },
        { type: 'tip', text: 'Order early. Most butchers stop taking Eid orders two days before.' },
      ],
};
const eventPost: BlogPost = {
  ...upcoming[0]!,
  cover: undefined,
  excerpt: 'Twenty of our sellers will be there with sweets, grills and tea.',
  body: [
    {
      type: 'paragraph',
      text: 'Twenty of our sellers will be there with sweets, grills and tea. Entry is free.',
    },
  ],
};
const NOW = Date.parse('2026-12-23T00:00:00Z');
// A scheduled event: a live page would offer Add to calendar, a preview does not.
const scheduledEvent: BlogPost =
  eventPost.event === undefined
    ? eventPost
    : {
        ...eventPost,
        event: Object.fromEntries(
          Object.entries({ ...eventPost.event, status: 'scheduled' }).filter(
            ([key]) => key !== 'statusMessage',
          ),
        ) as unknown as NonNullable<BlogPost['event']>,
      };

function Page() {
  switch (s) {
    case 'post':
      return (
        <BlogPostPage
          post={post}
          images={images}
          products={products}
          more={posts.slice(2, 5)}
          nowMs={NOW}
          categoryParent={recipes}
        />
      );
    case 'preview':
      // The blog post preview (PR 4.5): the strip, then the post without Add to calendar.
      return (
        <>
          <PreviewBar state="in_review" versionNo={3} />
          <BlogPostPage
            post={scheduledEvent}
            images={images}
            products={new Map()}
            more={[]}
            nowMs={NOW}
            preview
          />
        </>
      );
    case 'event':
      return (
        <BlogPostPage post={eventPost} images={images} products={new Map()} more={[]} nowMs={NOW} />
      );
    case 'category':
      return (
        <BlogCategoryPage
          category={{
            ...recipes,
            description: 'Everyday and festive cooking with products from our sellers.',
            coverImageId: ID(960),
            subcategories: [
              { id: ID(12), slug: 'ramadan', name: 'Ramadan', parentId: ID(2), posts: 9 },
              {
                id: ID(13),
                slug: 'quick-dinners',
                name: 'Quick dinners',
                parentId: ID(2),
                posts: 6,
              },
            ],
            posts: 24,
          }}
          list={{ items: [posts[3]!, posts[4]!, posts[0]!], page: 2, hasMore: true }}
          chips={chips}
          images={images}
        />
      );
    case 'from':
      return (
        <>
          <BrandPage page={sampleBrandPage('saffron-co', 1, 8, false)!} />
          <FromTheBlogView
            posts={
              rtl
                ? [
                    card(31, {
                      title: 'زعفران خوب را چطور بشناسیم',
                      excerpt: 'سه نشانهٔ ساده پیش از خرید.',
                    }),
                    card(32, {
                      title: 'دیدار با خانوادهٔ Saffron & Co',
                      fromSeller: true,
                      author: undefined,
                    }),
                  ]
                : [
                    card(31, {
                      title: 'How to tell good saffron',
                      excerpt: 'Three simple signs before you buy.',
                    }),
                    card(32, {
                      kind: 'brand',
                      title: 'Meet the family behind Saffron & Co',
                      excerpt: 'Four generations of growers.',
                      fromSeller: true,
                      author: undefined,
                    }),
                    card(33, {
                      kind: 'news',
                      title: 'Same-day delivery now reaches Logan',
                      excerpt: '',
                      category: { id: ID(4), slug: 'news', name: 'News' },
                      cover: undefined,
                    }),
                  ]
            }
            images={images}
            nowMs={Date.parse('2026-12-23T00:00:00Z')}
            headingId="bl-from-h-brand"
          />
        </>
      );
    case 'tag':
      return (
        <BlogTagPage
          tag={{ id: ID(3), slug: 'eid', name: 'Eid', posts: 2 }}
          list={{ items: [posts[0]!, posts[4]!], page: 1, hasMore: false }}
          chips={chips}
          images={images}
        />
      );
    case 'empty':
      return (
        <BlogCategoryPage
          category={{
            id: ID(13),
            slug: 'quick-dinners',
            name: 'Quick dinners',
            parent: recipes,
            subcategories: [],
            posts: 0,
          }}
          siblings={[
            { id: ID(12), slug: 'ramadan', name: 'Ramadan', parentId: ID(2), posts: 9 },
            { id: ID(13), slug: 'quick-dinners', name: 'Quick dinners', parentId: ID(2), posts: 6 },
          ]}
          list={{ items: [], page: 1, hasMore: false }}
          chips={chips}
          images={images}
        />
      );
    case 'events-empty':
      return (
        <BlogEvents list={{ items: [], page: 1, hasMore: false }} chips={chips} images={images} />
      );
    default:
      return (
        <BlogIndex
          list={{ items: posts, page: 1, hasMore: true }}
          chips={chips}
          images={images}
          upcoming={upcoming}
        />
      );
  }
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider
    locale={rtl ? 'fa' : 'en'}
    messages={messages}
    timeZone="Australia/Brisbane"
  >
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
        {/* The shell's main column: its gutters are the ones the chip row bleeds into. */}
        <main className="main">
          <Page />
        </main>
      </div>
    </StoreProvider>
  </NextIntlClientProvider>,
);
