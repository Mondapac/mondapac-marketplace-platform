import { useTranslations } from 'next-intl';
import { ISSUER_STATES, issuersPath } from './types.ts';

/** The state filter as links, so the page stays server-rendered and the filter lives in the URL. */
export function StateFilter({
  active,
  typeId = null,
}: {
  readonly active: string | null;
  /** The type the list shows, kept when the state changes. */
  readonly typeId?: string | null;
}) {
  const t = useTranslations('certificates.issuers');
  const items = [null, ...ISSUER_STATES];
  return (
    <nav aria-label={t('filter.label')} className="flex flex-wrap gap-2">
      {items.map((state) => {
        const current = state === active;
        return (
          <a
            key={state ?? 'all'}
            href={issuersPath({ state, type: typeId })}
            aria-current={current ? 'true' : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${current ? 'border-link font-medium text-link' : 'border-line text-fg-muted'}`}
          >
            {state === null ? t('filter.all') : t(`state.${state}`)}
          </a>
        );
      })}
    </nav>
  );
}

/** Which type the list is narrowed to (a link from a type's page), and the way back to all. */
export function TypeFilterLine({
  name,
  state,
}: {
  readonly name: string;
  readonly state: string | null;
}) {
  const t = useTranslations('certificates.issuers');
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="min-w-0 wrap-anywhere">{t('filter.type', { name })}</span>
      <a className="font-medium text-link underline" href={issuersPath({ state })}>
        {t('filter.all-types')}
      </a>
    </p>
  );
}
