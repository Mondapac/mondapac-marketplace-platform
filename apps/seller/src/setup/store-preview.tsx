import { Card, Icon } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** The store's name and address as a customer reads them, while the seller types. */
export function StorePreview({
  address,
  name,
}: {
  readonly address: string;
  readonly name: string;
}) {
  const t = useTranslations('sellers.store.preview');
  const typed = name.trim();
  return (
    <Card title={t('title')}>
      <div className="overflow-hidden rounded-md border border-line">
        <p className="min-h-9 bg-muted px-3 py-2 text-sm break-all text-fg-secondary">
          <bdi dir="ltr">{address}</bdi>
        </p>
        <div className="flex items-center gap-3 p-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-selected text-link">
            <Icon name="store" />
          </span>
          <p
            className={`min-w-0 font-semibold break-words ${typed === '' ? 'text-fg-muted' : 'text-fg'}`}
          >
            <bdi>{typed === '' ? t('no-name') : typed}</bdi>
          </p>
        </div>
      </div>
      <p className="text-sm text-fg-muted">{t('later')}</p>
    </Card>
  );
}
