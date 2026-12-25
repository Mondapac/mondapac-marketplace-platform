import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** Where the Market's rule is changed: the row on Settings, Approval rules. */
export const TYPE_RULE_SETTING_ID = 'type-approval-rule';
const RULE_HREF = `/settings/review-policy#setting-${TYPE_RULE_SETTING_ID}`;

/** Why nobody can approve this: a second admin is needed and there is none (FE-161). */
export function OnlyApproverNote({ canOpenRule }: { readonly canOpenRule: boolean }) {
  const t = useTranslations('certificates.types.only-approver');
  return (
    <Banner tone="attention">
      {t('body')}{' '}
      {canOpenRule ? (
        <a className="font-medium underline" href={RULE_HREF}>
          {t('open-rule')}
        </a>
      ) : (
        t('ask')
      )}
    </Banner>
  );
}
