import { Card, DataList } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatInstantInZone } from '../shared/format.ts';
import { known } from './format.ts';
import { REGISTER_STATES, type RegisterCheckRead } from './register-check-types.ts';
import { RegisterRelookup } from './register-relookup.tsx';

/**
 * The register state of the number the seller has saved, while no submission waits for a decision:
 * a "not found" already stops the seller from submitting, so a reviewer can ask again here. A
 * waiting submission has the same button in its own register card (`ReviewView`).
 */
export async function RegisterNowCard({
  sellerId,
  check,
  csrfToken,
  zone,
}: {
  readonly sellerId: string;
  readonly check: RegisterCheckRead;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  return (
    <Card title={t('sellers.relookup.now.title')}>
      <p className="text-sm text-fg-muted">{t('sellers.relookup.now.body')}</p>
      <DataList
        rows={[
          {
            label: t('sellers.review.register.state'),
            value: t(
              `sellers.review.register.state-value.${known(check.state, [...REGISTER_STATES])}`,
            ),
          },
          {
            label: t('sellers.review.register.checked'),
            value:
              check.checkedAt === null ? null : formatInstantInZone(check.checkedAt, locale, zone),
          },
          {
            label: t('sellers.relookup.now.submit'),
            value: t(
              `sellers.relookup.now.${check.blocksSubmit ? 'submit-blocked' : 'submit-open'}`,
            ),
          },
        ]}
        missing={t('sellers.review.not-given')}
      />
      <RegisterRelookup sellerId={sellerId} csrfToken={csrfToken} />
    </Card>
  );
}
