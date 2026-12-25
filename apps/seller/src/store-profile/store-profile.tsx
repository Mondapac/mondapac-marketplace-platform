'use client';

import {
  Banner,
  Card,
  SaveBar,
  SettingsPage,
  SettingsViewOnlyBanner,
  type LastChangedValue,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useChangeHistory } from '../settings/last-changed.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { BusinessActivitiesCard } from './business-activities-card.tsx';
import type { BusinessActivitiesCardData } from './business-activities.ts';
import type { StoreProfileView } from './types.ts';
import type { StoreSettingsView } from './minimum-order.ts';
import { useMinimumOrder } from './use-minimum-order.tsx';
import {
  useHandledAllergens,
  type AllergenGroup,
  type AllergenName,
} from './use-handled-allergens.tsx';
import { useStoreProfile } from './use-store-profile.tsx';

/** The later of two changes; a missing one loses. */
function newest(a: LastChangedValue | null, b: LastChangedValue | null): LastChangedValue | null {
  if (a === null) return b;
  if (b === null) return a;
  return Date.parse(b.at) > Date.parse(a.at) ? b : a;
}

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
  allergens = null,
  allergenGroups = [],
  activities = 'hidden',
  locale = 'en',
  requestChange = false,
  beforeApproval = false,
}: {
  readonly initial: StoreProfileView;
  readonly csrfToken: string;
  readonly canEdit: boolean;
  /** The Market's certification claim terms, from the API, for the live About warning. */
  readonly claimTerms?: readonly string[];
  /** The store settings for the minimum order card; null hides the card. */
  readonly settings?: StoreSettingsView | null;
  /** The Market's allergen list for "Allergens handled on site"; null hides that card. */
  readonly allergens?: readonly AllergenName[] | null;
  readonly allergenGroups?: readonly AllergenGroup[];
  /** The Business activities card; `hidden` leaves it out. It is not part of the save bar. */
  readonly activities?: BusinessActivitiesCardData | 'hidden' | 'unavailable';
  readonly locale?: string;
  /** Opens "Request a change…" at once (reached from a "no activity" message). */
  readonly requestChange?: boolean;
  /** The seller waits for its approval: the text and the logo only, and no buyer sees them. */
  readonly beforeApproval?: boolean;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const profile = useStoreProfile({ initial, csrfToken, claimTerms });
  // The minimum order and the allergens handled on site are one resource with one version.
  const settingsVersion = useRef(settings?.version ?? 0);
  const minimum = useMinimumOrder({ initial: settings, csrfToken, version: settingsVersion });
  const handled = useHandledAllergens({
    initial: settings,
    allergens,
    groups: allergenGroups,
    version: settingsVersion,
    csrfToken,
  });
  // The page's one save bar counts and saves every resource: the profile, the minimum order and
  // the allergens handled on site.
  const count = profile.count + (minimum.dirty ? 1 : 0) + (handled.dirty ? 1 : 0);
  const saving = profile.saving || minimum.saving || handled.saving;
  // The newest change after a minimum order save (BUG-052): that save answers no `lastChanged`, so
  // the profile is read again for it. The profile's own saves keep theirs in `profile`.
  const [afterMinimum, setAfterMinimum] = useState<LastChangedValue | null>(null);
  async function submit() {
    // A refused profile save leaves the page as it is: the minimum order waits for the next try.
    if (!(await profile.save())) return;
    const settingsChanged = minimum.dirty || handled.dirty;
    if (minimum.dirty && (await minimum.save()) !== 'saved') return;
    if (handled.dirty && (await handled.save()) !== 'saved') return;
    if (settingsChanged) {
      const fresh = await callApi<StoreProfileView>('GET', 'sellers/store-profile');
      if (fresh.ok && fresh.body.lastChanged) setAfterMinimum(fresh.body.lastChanged);
    }
  }
  function discard() {
    profile.discard();
    minimum.discard();
    handled.discard();
  }
  // The page's history holds the text, the pictures and the minimum order (BUG-052).
  const changeHistory = useChangeHistory(
    newest(profile.lastChanged, afterMinimum),
    'sellers/store-profile/history',
  );

  const banners = [
    beforeApproval ? (
      <Banner key="before-approval" tone="info">
        {t('settings.before-approval')}
      </Banner>
    ) : null,
    canEdit ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('settings.view-only.title')}>
        {t('store-profile.view-only')}
      </SettingsViewOnlyBanner>
    ),
    ...profile.banners,
    minimum.banner,
    handled.banner,
  ].filter((node) => node !== null);

  return (
    <SettingsPage
      title={t('store-profile.title')}
      lastChanged={beforeApproval ? undefined : changeHistory.line}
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
      {profile.pictures(canEdit, beforeApproval ? ['logo'] : undefined)}
      {minimum.section(canEdit)}
      {handled.section(canEdit)}
      {activities === 'hidden' ? null : activities === 'unavailable' ? (
        <Card title={t('store-profile.activities.title')}>
          <Banner tone="critical">{t('store-profile.activities.unavailable')}</Banner>
        </Card>
      ) : (
        <BusinessActivitiesCard
          data={activities}
          locale={locale}
          csrfToken={csrfToken}
          openOnLoad={requestChange}
        />
      )}
    </SettingsPage>
  );
}
