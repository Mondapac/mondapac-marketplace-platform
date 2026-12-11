import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PhotoStudioCard } from '../../src/sellers/photo-studio-card.tsx';
import type { SellerPhotoStudio } from '../../src/sellers/photo-studio-types.ts';

// Photo studio 3i: the seller page's Photo studio card. `?shot=plan|override|market-off|studio-off`.
const base: SellerPhotoStudio = {
  studioEnabled: true,
  cutoutAvailable: true,
  used: 128,
  resetsOn: '2027-01-01',
  photos: {
    photos: 86,
    studio: 61,
    original: 9,
    originalForced: 0,
    processing: 4,
    failed: 0,
    waiting: 12,
  },
};
const plan = {
  value: { cutoutMode: 'automatic', cutoutsPerMonth: 300, whenLimitReached: 'no-cutout' },
  source: 'plan',
  endsAt: null,
} as const;
const shots = {
  plan: { studio: base, grant: plan },
  override: {
    studio: { ...base, photos: { ...base.photos, originalForced: 2, failed: 3 } },
    grant: {
      value: { cutoutMode: 'automatic', cutoutsPerMonth: 1500, whenLimitReached: 'no-cutout' },
      source: 'override',
      endsAt: '2027-02-15T00:00:00Z',
    },
  },
  'market-off': { studio: { ...base, cutoutAvailable: false }, grant: plan },
  'studio-off': {
    studio: {
      ...base,
      studioEnabled: false,
      cutoutAvailable: false,
      used: 0,
      photos: { ...base.photos, studio: 0, original: 0, processing: 0, waiting: 86 },
    },
    grant: plan,
  },
} as const;

const shot = (new URLSearchParams(window.location.search).get('shot') ??
  'plan') as keyof typeof shots;
const { studio, grant } = shots[shot];
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-[760px] p-4">
      <PhotoStudioCard studio={studio} grant={grant} showGrant zone="Australia/Brisbane" />
    </main>
  </NextIntlClientProvider>,
);
