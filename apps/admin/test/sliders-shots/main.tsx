import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { withCampaigns } from '../campaign-dates-data.ts';
import { SliderEditor } from '../../src/content/sliders/slider-editor.tsx';
import { SlidersList } from '../../src/content/sliders/sliders-list.tsx';
import { SliderSchedule } from '../../src/content/sliders/slider-schedule.tsx';
import { DOCUMENT, IDS, LIST, SCHEDULE, answerOf, uuid, viewOf } from '../sliders-data.ts';

const hash = window.location.hash.slice(1);
const can = hash !== 'readonly';
const gates = {
  canEdit: can,
  canPause: can,
  canPublish: can && hash !== 'editor-only',
  canPickStores: true,
  canPickBrands: true,
  canPickPromotions: true,
  canPreviewPage: true,
};
/** The first slide follows the first order discount, held by the tax ruling (PR 1.5). */
const OFFER_DOCUMENT = {
  ...DOCUMENT,
  slides: [
    {
      ...DOCUMENT.slides[0]!,
      when: { kind: 'offer' as const, offer: { kind: 'first-order' as const }, showLine: true },
    },
    ...DOCUMENT.slides.slice(1),
  ],
};
const PLATFORM_OFFERS = {
  items: [
    {
      id: '01990000-0000-7000-8000-000000000950',
      name: 'Summer 10% off',
      code: null,
      testMode: false,
      displayStatus: 'ACTIVE',
    },
    {
      id: '01990000-0000-7000-8000-000000000951',
      name: 'Weekend free delivery boost',
      code: null,
      testMode: false,
      displayStatus: 'SCHEDULED',
    },
  ],
  total: 2,
};
/** The first slide with its point off-centre and a phone picture of its own (PR 2.2). */
const PHONE_VIEW = {
  draft: {
    ...viewOf().draft,
    document: {
      ...DOCUMENT,
      slides: DOCUMENT.slides.map((slide, n) =>
        n === 0 && slide.picture !== null
          ? {
              ...slide,
              picture: {
                ...slide.picture,
                focus: { x: 72, y: 40 },
                phone: { ref: uuid(950), focus: { x: 50, y: 30 } },
              },
            }
          : slide,
      ),
    },
  },
};
/** The first slide with words only, as the pilot data makes it. */
const PLAIN_VIEW = {
  draft: {
    ...viewOf().draft,
    document: {
      ...DOCUMENT,
      slides: DOCUMENT.slides.map((slide, n) =>
        n === 0 ? { ...slide, style: 'beside' as const, picture: null } : slide,
      ),
    },
  },
};
const view = viewOf(
  hash === 'offer'
    ? {
        draft: { ...viewOf().draft, document: OFFER_DOCUMENT },
        published: { version: 5, document: OFFER_DOCUMENT, publishedAt: '2026-12-22T01:00:00Z' },
        slides: { ...viewOf().slides, [IDS.live]: { on: true, link: 'live', site: 'offer-held' } },
        offers: {
          'first-order': {
            status: 'found',
            state: 'held',
            heldBy: 'tax-ruling',
            label: 'First order discount',
            startsAt: null,
            endsAt: null,
            timeZone: 'Australia/Brisbane',
            line: { kind: 'reward', reward: { kind: 'percent', bps: 1000 } },
          },
        },
      }
    : hash === 'missing'
      ? {
          status: 'draft',
          published: null,
          versions: [],
          slides: {},
          missing: [
            { path: 'slides[2].picture', code: 'incomplete' },
            { path: 'slides[3].picture.alt', code: 'incomplete' },
          ],
          blockedFields: ['slides[0].text'],
        }
      : hash === 'empty'
        ? {
            status: 'draft',
            published: null,
            versions: [],
            slides: {},
            missing: [{ path: 'slides', code: 'incomplete' }],
            draft: { ...viewOf().draft, document: { ...DOCUMENT, slides: [] } },
          }
        : hash === 'paused'
          ? { status: 'paused', pausedAt: '2026-12-23T02:00:00Z' }
          : hash === 'warnings'
            ? {
                warnings: [
                  { code: 'link-broken', slideId: IDS.broken },
                  { code: 'ending-soon', slideId: IDS.live, endsAt: '2026-12-25T14:00:00Z' },
                  { code: 'no-phone-picture', slideId: IDS.live },
                ],
              }
            : hash === 'phone'
              ? PHONE_VIEW
              : hash === 'plain'
                ? PLAIN_VIEW
                : {},
);

const counts = (impressions: number, clicks: number) => ({ impressions, clicks });
/** The numbers of the Performance tab and the list's columns (slider PR 4.1). */
const STATS = {
  from: '2026-11-26',
  to: '2026-12-23',
  truncated: false,
  sliders: [
    {
      sliderId: view.id,
      ...counts(71204, 2281),
      phone: counts(42100, 1530),
      desktop: counts(29104, 751),
      slides: [
        {
          slideId: IDS.live,
          ...counts(31510, 1323),
          phone: counts(19800, 970),
          desktop: counts(11710, 353),
        },
        {
          slideId: IDS.scheduled,
          ...counts(16870, 489),
          phone: counts(9900, 330),
          desktop: counts(6970, 159),
        },
        {
          slideId: IDS.broken,
          ...counts(9120, 155),
          phone: counts(5400, 97),
          desktop: counts(3720, 58),
        },
        {
          slideId: IDS.picture,
          ...counts(8204, 214),
          phone: counts(4800, 92),
          desktop: counts(3404, 122),
        },
        {
          slideId: '0190a000-0000-7000-8000-000000000699',
          ...counts(5500, 100),
          phone: counts(2200, 41),
          desktop: counts(3300, 59),
        },
      ],
      days: [],
    },
    {
      sliderId: LIST.items[1]!.id,
      ...counts(9305, 428),
      phone: counts(5000, 250),
      desktop: counts(4305, 178),
      slides: [],
      days: [],
    },
  ],
};

window.fetch = withCampaigns(((input: string, init?: RequestInit) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        input.startsWith('/api/promotions/admin/promotions?')
          ? PLATFORM_OFFERS
          : input.startsWith('/api/engagement/admin/slider-stats?')
            ? STATS
            : (answerOf(
                input.replace(/^\/api\//, ''),
                typeof init?.body === 'string' ? (JSON.parse(init.body) as { q?: string }) : {},
              ) ?? view),
      ),
      { status: 200 },
    ),
  )) as typeof fetch);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-[1100px] p-4">
      {hash === 'schedule' ? (
        <SliderSchedule schedule={SCHEDULE as never} />
      ) : hash.startsWith('list') ? (
        <SlidersList
          list={hash === 'list-empty' ? { ...LIST, items: [] } : LIST}
          gates={gates}
          csrfToken="c"
          zone="Australia/Brisbane"
          paging="pages"
          accountId="acc"
          marketId="AU"
        />
      ) : (
        <SliderEditor
          view={view}
          canOpenCampaigns
          gates={gates}
          csrfToken="c"
          zone="Australia/Brisbane"
          marketId="AU"
        />
      )}
    </div>
  </NextIntlClientProvider>,
);
