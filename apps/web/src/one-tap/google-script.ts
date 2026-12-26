// Google's One Tap library in this document (guest sign-up PR 4.1c). A script that ran cannot be
// taken out again, so once it was put here the document stays marked until it is gone: checkout
// refuses to show card fields beside it (../checkout/stripe-card.ts). This file is all checkout
// takes from One Tap.

export const GOOGLE_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

/** What the page uses of `google.accounts.id`. */
export interface GoogleId {
  initialize(settings: {
    readonly client_id: string;
    readonly nonce: string;
    readonly callback: (answer: { readonly credential?: unknown }) => void;
    readonly auto_select: false;
    readonly cancel_on_tap_outside: false;
    readonly context: 'signin';
  }): void;
  prompt(): void;
  cancel(): void;
}

declare global {
  interface Window {
    google?: { readonly accounts?: { readonly id?: GoogleId } };
  }
}

let added = false;

/** Whether Google's script is, or ever was, in this document. */
export const googleScriptInDocument = (): boolean =>
  added ||
  window.google?.accounts !== undefined ||
  document.querySelector('script[src^="https://accounts.google.com/"]') !== null;

const cardFieldsInDocument = (): boolean =>
  (window as { Stripe?: unknown }).Stripe !== undefined ||
  document.querySelector('script[src*="js.stripe.com/"]') !== null;

let loading: Promise<GoogleId | null> | null = null;

/**
 * Loads the library once per document; null when it did not come (a content blocker, no network),
 * and then it is not asked for again here. Never into a document that holds card fields.
 */
export function loadGoogle(nonce: string | null): Promise<GoogleId | null> {
  if (cardFieldsInDocument()) return Promise.resolve(null);
  loading ??= new Promise((resolve) => {
    added = true;
    const script = document.createElement('script');
    script.src = GOOGLE_SCRIPT_SRC;
    script.async = true;
    if (nonce !== null) script.setAttribute('nonce', nonce);
    script.onload = () => resolve(window.google?.accounts?.id ?? null);
    script.onerror = () => resolve(null);
    document.head.append(script);
  });
  return loading;
}

/** Takes Google's window away, if one is open. */
export function cancelGoogle(): void {
  window.google?.accounts?.id?.cancel();
}

/** Forgets the script (tests: each one is a document of its own). */
export function forgetGoogle(): void {
  added = false;
  loading = null;
  delete window.google;
  document.querySelector(`script[src="${GOOGLE_SCRIPT_SRC}"]`)?.remove();
}
