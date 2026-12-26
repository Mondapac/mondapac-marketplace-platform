'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';

/** The way back to checkout at the top of a store page opened from its summary. */
export function BackToCheckout() {
  const t = useTranslations('seller');
  const router = useRouter();
  const { whenCartSent, openingCheckout } = useStore();
  return (
    <Link
      className="bkck"
      href="/checkout"
      aria-busy={openingCheckout || undefined}
      onNavigate={(event) => {
        event.preventDefault();
        whenCartSent(() => router.push('/checkout'));
      }}
    >
      <Icon name="chevl" />
      {t('back-to-checkout')}
    </Link>
  );
}
