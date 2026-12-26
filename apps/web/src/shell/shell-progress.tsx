'use client';

import { NavigationProgress } from './navigation-progress.tsx';
import { useStore } from './store-context.tsx';

/** The top bar of the store shell: for a link, and for a Checkout button on its way to checkout. */
export function ShellProgress() {
  return <NavigationProgress active={useStore().openingCheckout} />;
}
