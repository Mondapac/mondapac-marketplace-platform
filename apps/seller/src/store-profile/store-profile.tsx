'use client';

import { SaveBar, SettingsPage, SettingsViewOnlyBanner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useChangeHistory } from '../settings/last-changed.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import type { StoreProfileView } from './types.ts';
import type { StoreSettingsView } from './minimum-order.ts';
import { useMinimumOrder } from './use-minimum-order.tsx';
import { useStoreProfile } from './use-store-profile.tsx';

/**
 * The seller's Store profile settings: the About text, the logo and the banner. Every save is
 * public at once (no review). They are the page's one form, with the one save bar: a picture
 * chosen or removed is staged with a preview and saved with the text, in one versioned save, and
 * Discard puts everything back. The form keeps the version it loaded, so a save never overwrites
 * a newer profile it has not shown.
 */
export function StoreProfile({
  initial,
  csrfToken,
  canEdit,
  claimTerms = [],
  settings = null,
}: {
  readonly initial: StoreProfileView;
  readonly csrfToken: string;
  readonly canEdit: boolean;
  /** The Market's certification claim terms, from the API, for the live About warning. */
  readonly claimTerms?: readonly string[];
  /** The store settings for the minimum order card; null hides the card. */
  readonly settings?: StoreSettingsView | null;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const profile = useStoreProfile({ initial, csrfToken, claimTerms });
  const minimum = useMinimumOrder({ initial: settings, csrfToken });
  // The page's one save bar counts and saves both resources: the profile and the minimum order.
  const count = profile.count + (minimum.dirty ? 1 : 0);
  const saving = profile.saving || minimum.saving;
  async function submit() {
    // A refused profile save leaves the page as it is: the minimum order waits for the next try.
    if (!(await profile.save())) return;
    if (minimum.dirty) await minimum.save();
  }
  function discard() {
    profile.discard();
    minimum.discard();
  }
  // One save carries the text and the pictures, so the form's last change is the page's.
  const changeHistory = useChangeHistory(profile.lastChanged, 'sellers/store-profile/history');

  const banners = [
    canEdit ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('settings.view-only.title')}>
        {t('store-profile.view-only')}
      </SettingsViewOnlyBanner>
    ),
    ...profile.banners,
    minimum.banner,
  ].filter((node) => node !== null);

  return (
    <SettingsPage
      title={t('store-profile.title')}
      lastChanged={changeHistory.line}
      overlay={changeHistory.drawer}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canEdit ? () => void submit() : undefined}
      dirty={canEdit && count > 0}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canEdit ? (
          <SaveBar
            {...chrome.saveBar({
              count,
              errorCount: profile.errorCount + (minimum.invalid ? 1 : 0),
              saving,
              onDiscard: discard,
            })}
          />
        ) : null
      }
    >
      {profile.about(canEdit)}
      {profile.pictures(canEdit)}
      {minimum.section(canEdit)}
    </SettingsPage>
  );
}
