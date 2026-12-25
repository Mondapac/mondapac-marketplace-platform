import 'server-only';
import { redirect } from 'next/navigation';
import { SETUP_ROOT } from '../setup/steps.ts';
import { STORE_PROFILE_VIEW_PERMISSION, type StoreProfileView } from '../store-profile/types.ts';
import {
  FOOD_VOCABULARY_PATH,
  STORE_SETTINGS_EDIT_PERMISSION,
  STORE_SETTINGS_PATH,
  type StoreSettingsView,
} from '../store-profile/minimum-order.ts';
import type { AllergenGroup, AllergenName } from '../store-profile/use-handled-allergens.tsx';
import {
  ACTIVITY_CHOICES_PATH,
  ACTIVITY_CHOICES_PERMISSION,
  ACTIVITY_REQUEST_PERMISSION,
  ACTIVITY_REQUESTS_PATH,
  type ActivityCatalogue,
  type ActivityRequests,
  type BusinessActivitiesCardData,
} from '../store-profile/business-activities.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type StoreProfilePage =
  | {
      readonly kind: 'ok';
      readonly session: SellerSession;
      readonly view: StoreProfileView;
      /** The Market's claim terms for the live warning; empty when they could not be read. */
      readonly claimTerms: readonly string[];
      /** The store settings (minimum order); null when the member may not read them or they failed. */
      readonly settings: StoreSettingsView | null;
      /** The Market's allergen list for "Allergens handled on site"; null hides that card. */
      readonly allergens: readonly AllergenName[] | null;
      readonly allergenGroups: readonly AllergenGroup[];
      /**
       * The Business activities card: `hidden` when the member may not ask for a change,
       * `unavailable` when a read failed (the card says so; the rest of the page still works).
       */
      readonly activities: BusinessActivitiesCardData | 'hidden' | 'unavailable';
      /** The seller waits for its approval (ADR-0071 decision 2): the text and the logo only. */
      readonly beforeApproval: boolean;
    }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  /** `session` is set when only the profile failed to load: the page then keeps its settings shell. */
  | { readonly kind: 'unavailable'; readonly session?: SellerSession };

/**
 * The session and the store profile for the Store profile settings page. A waiting seller may prepare
 * the text and the logo, when the API says so (ADR-0071 decision 2); refused, it goes back to its
 * setup. Everything else on the page opens with the approval and is not read before it.
 */
export async function loadStoreProfilePage(): Promise<StoreProfilePage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  if (session.sellerAccessState === 'rejected') redirect(SETUP_ROOT);
  const beforeApproval = session.sellerAccessState === 'pending';
  if (!session.permissionKeys.includes(STORE_PROFILE_VIEW_PERMISSION)) {
    return { kind: 'no-access', session };
  }
  const profile = await serverGet<StoreProfileView>('sellers/store-profile');
  if (profile.kind === 'signed-out') redirect('/session-ended');
  if (profile.kind === 'forbidden' && beforeApproval) redirect(SETUP_ROOT);
  if (profile.kind !== 'ok') return { kind: 'unavailable', session };
  if (beforeApproval) {
    return {
      kind: 'ok',
      session,
      view: profile.body,
      claimTerms: [],
      settings: null,
      allergens: null,
      allergenGroups: [],
      activities: 'hidden',
      beforeApproval,
    };
  }
  // Only for the live warning: when the terms cannot be read the field simply does not warn
  // early, and the save check (the authority) still refuses a claim.
  const terms = await serverGet<{ readonly terms: readonly string[] }>(
    'sellers/store-profile/claim-terms',
  );
  // The minimum order is its own resource under its own key; a failed read only hides its card.
  let settings: StoreSettingsView | null = null;
  let allergens: readonly AllergenName[] | null = null;
  let allergenGroups: readonly AllergenGroup[] = [];
  if (session.permissionKeys.includes(STORE_SETTINGS_EDIT_PERMISSION)) {
    const read = await serverGet<StoreSettingsView>(STORE_SETTINGS_PATH);
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'ok') settings = read.body;
    // The panel is English: the names in English, else the Market's default language.
    const vocabulary = await serverGet<{
      readonly allergens?: readonly AllergenName[];
      readonly groups?: readonly AllergenGroup[];
    }>(`${FOOD_VOCABULARY_PATH}?locale=en`, { anonymous: true });
    if (vocabulary.kind === 'ok' && Array.isArray(vocabulary.body.allergens)) {
      allergens = vocabulary.body.allergens;
      if (Array.isArray(vocabulary.body.groups)) allergenGroups = vocabulary.body.groups;
    }
  }
  return {
    kind: 'ok',
    session,
    view: profile.body,
    settings,
    allergens,
    allergenGroups,
    activities: await loadActivities(session),
    beforeApproval,
    claimTerms: terms.kind === 'ok' && Array.isArray(terms.body.terms) ? terms.body.terms : [],
  };
}

/** The Business activities card's two reads, for a member who may ask for a change. */
async function loadActivities(
  session: SellerSession,
): Promise<BusinessActivitiesCardData | 'hidden' | 'unavailable'> {
  const keys = session.permissionKeys;
  if (!keys.includes(ACTIVITY_REQUEST_PERMISSION) || !keys.includes(ACTIVITY_CHOICES_PERMISSION)) {
    return 'hidden';
  }
  const [requests, catalogue] = await Promise.all([
    serverGet<ActivityRequests>(ACTIVITY_REQUESTS_PATH),
    serverGet<ActivityCatalogue>(ACTIVITY_CHOICES_PATH),
  ]);
  if (requests.kind === 'signed-out' || catalogue.kind === 'signed-out') redirect('/session-ended');
  if (requests.kind !== 'ok' || catalogue.kind !== 'ok') return 'unavailable';
  return { requests: requests.body, catalogue: catalogue.body };
}
