import { NextIntlClientProvider } from 'next-intl';
import { useRef } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { useHandledAllergens } from '../../src/store-profile/use-handled-allergens.tsx';

// "Allergens handled on site" of the Store profile page (diet and allergen plan DA3, decision P2):
// nothing ticked yet, and three allergens saved.

const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'empty';
const ALLERGENS = [
  ['peanut', 'Peanut'],
  ['almond', 'Almond'],
  ['brazil-nut', 'Brazil nut'],
  ['cashew', 'Cashew'],
  ['hazelnut', 'Hazelnut'],
  ['macadamia', 'Macadamia'],
  ['pecan', 'Pecan'],
  ['pine-nut', 'Pine nut'],
  ['pistachio', 'Pistachio'],
  ['walnut', 'Walnut'],
  ['milk', 'Milk'],
  ['egg', 'Egg'],
  ['sesame', 'Sesame'],
  ['soy', 'Soy'],
  ['fish', 'Fish'],
  ['crustacean', 'Crustacean'],
  ['mollusc', 'Mollusc'],
  ['lupin', 'Lupin'],
  ['wheat', 'Wheat'],
  ['gluten', 'Gluten'],
  ['sulphites', 'Sulphites'],
].map(([code, name]) => ({ code: code!, name: name! }));

function Page() {
  const version = useRef(3);
  const handled = useHandledAllergens({
    initial: {
      version: 3,
      minimumOrder: null,
      currency: 'AUD',
      maximumAmount: 10_000_000,
      handledAllergens: scenario === 'saved' ? ['milk', 'egg', 'sesame'] : [],
    },
    allergens: ALLERGENS,
    groups: [{ code: 'tree-nuts', members: ALLERGENS.slice(1, 10).map((item) => item.code) }],
    version,
    csrfToken: 'csrf',
  });
  return <>{handled.section(true)}</>;
}

createRoot(globalThis.document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <Page />
    </main>
  </NextIntlClientProvider>,
);
