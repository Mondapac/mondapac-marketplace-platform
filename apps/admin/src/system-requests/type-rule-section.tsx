'use client';

import { Banner, LoadError, SettingRow, SettingsSection, SettingSwitch } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { TYPE_RULE_SETTING_ID } from '../certificates/type-registry/only-approver-note.tsx';
import type { TypeApprovalRule } from '../certificates/type-registry/types.ts';

/**
 * Whether a new or reactivated certificate type needs a second admin. The switch changes the
 * page's draft only; the Save bar and the two-step code save it, like the areas above. It is
 * certification's own rule, not the Certification area of the table.
 */
export function TypeRuleSection({
  rule,
  required,
  canEdit,
  editors,
  changed,
  onChange,
  onRetry,
}: {
  /** Null when it could not be read. */
  readonly rule: TypeApprovalRule | null;
  /** The draft. */
  readonly required: boolean;
  readonly canEdit: boolean;
  /** How many admins may approve a certificate type; null when that is not known. */
  readonly editors: number | null;
  /** "by Admin, 24 Dec 2026", or "Default". */
  readonly changed: string;
  readonly onChange: (required: boolean) => void;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('system-requests.policy.type-rule');
  const root = useTranslations();
  if (rule === null) {
    return (
      <SettingsSection title={t('title')}>
        <div className="px-5 py-4">
          <LoadError
            className="flex flex-col items-start gap-3"
            message={t('load-failed')}
            retryLabel={root('load.retry')}
            onRetry={onRetry}
          />
        </div>
      </SettingsSection>
    );
  }
  // Both lines speak to an admin who can approve a type and turn the switch: the one admin
  // counted is somebody else for a viewer who can do neither.
  const reminder =
    !canEdit || editors === null
      ? null
      : !rule.secondAdminRequired && editors > 1
        ? t('turn-on', { count: editors })
        : rule.secondAdminRequired && editors === 1
          ? t('only-one')
          : null;
  return (
    <SettingsSection title={t('title')}>
      {reminder === null ? null : (
        <div className="border-b border-line-row px-5 py-4">
          <Banner tone={rule.secondAdminRequired ? 'info' : 'attention'}>{reminder}</Banner>
        </div>
      )}
      <SettingRow
        settingId={TYPE_RULE_SETTING_ID}
        label={t('label')}
        help={
          <>
            {t(required ? 'help-on' : 'help-off')} {canEdit ? null : t('view-only')}
          </>
        }
        changed={required !== rule.secondAdminRequired}
        disabled={!canEdit}
      >
        <SettingSwitch checked={required} onCheckedChange={onChange} />
        <p className="mt-1 text-xs text-fg-muted">{changed}</p>
      </SettingRow>
    </SettingsSection>
  );
}
