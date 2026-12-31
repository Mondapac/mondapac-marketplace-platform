import { PANEL_KEY_PREFIX, type Panel } from '@mondapac/translation-kit';

// The panel texts anyone may read without signing in (ADR-0068 decision 3): what the pages before
// sign-in show. Every other panel text is private to the signed-in users of that panel.
//
// This is a closed list. Add a prefix only for a page a visitor sees before signing in, never for a
// convenience: a text under it is public from the next release. `panel-sign-in.spec.ts` compares the
// list with the pages under `app/(auth)` of both panels.

const SHARED = [
  'identity.accept.',
  'identity.check-email.',
  'identity.common.',
  'identity.error.',
  'identity.forgot-password.',
  'identity.link.',
  'identity.reset-password.',
  'identity.sign-in.',
  'identity.two-step.',
  // The frame around the form: the panel's name, the Market, the support address and the picture.
  'panel.',
  'showcase.',
  // Loading, not found and "this page could not be shown".
  'route.',
];

export const PANEL_SIGN_IN_PREFIXES: Readonly<Record<Panel, readonly string[]>> = {
  admin: [...SHARED, 'identity.enrol.'],
  seller: [
    ...SHARED,
    'identity.confirm-email.',
    'identity.confirm-reset.',
    'identity.sign-up.',
    'identity.stop-reminders.',
    // The first and last page of an admin's visit to a seller's panel (SEL-08).
    'support-view.enter.',
  ],
};

/** The same list as the catalogue names the keys. */
export const signInKeyPrefixes = (panel: Panel): readonly string[] =>
  PANEL_SIGN_IN_PREFIXES[panel].map((prefix) => `${PANEL_KEY_PREFIX[panel]}${prefix}`);
