import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { ORDER_HELP_REASONS } from './contact-topics.ts';

// The "Help with order" box of /help?order=REF (footer pages phase 2): the order page's "Get help
// with this order" lands here. Each reason opens the contact form with the order and its topic.
// The reference is shown only when it is shaped like one (checked by the route).

export async function OrderHelp({ reference }: { readonly reference: string }) {
  const t = await getTranslations('help-contact');
  return (
    <section className="order-help" aria-labelledby="order-help-title">
      <h2 id="order-help-title">
        {t('order-help-title')} <bdi dir="ltr">{reference}</bdi>
      </h2>
      <p>{t('order-help-question')}</p>
      <ul>
        {ORDER_HELP_REASONS.map(({ reason, topic }) => (
          <li key={reason}>
            <Link
              className="btn ghost"
              href={`/help/contact?${new URLSearchParams({ order: reference, topic, reason }).toString()}`}
            >
              {t(`reason.${reason}`)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
