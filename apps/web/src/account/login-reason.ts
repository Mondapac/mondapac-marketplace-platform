import type { EmailCodeSource } from './customer-api.ts';

/**
 * Why the log-in dialog opens, when the buyer asked for something that needs an account (guest
 * sign-up PR 2.2). The dialog's first step then says that instead of its general title. A plain
 * Log in (the header, the Account tab) has no reason. `pay` is a session that ended at checkout: the
 * page behind the dialog says so already, so the title stays the general one.
 */
export type LoginReason =
  | { readonly for: 'follow' | 'join'; readonly store: string }
  | {
      readonly for:
        'cart' | 'my-stores' | 'sellers' | 'club' | 'assistant' | 'food' | 'deliver' | 'invite';
    }
  | { readonly for: 'pay' }
  /** Another way in than the code of the sign-up popup, with the address typed there. */
  | { readonly for: 'popup'; readonly way: 'login' | 'forgot'; readonly email: string }
  /** Google One Tap did not log them in; the address Google named, or empty. */
  | { readonly for: 'one-tap'; readonly email: string };

/** The place the API counts a code of this dialog under; absent is `other`. */
export function codeSourceOf(reason: LoginReason | null): EmailCodeSource | undefined {
  switch (reason?.for) {
    case 'cart':
      return 'cart';
    case 'follow':
      return 'follow';
    case 'pay':
      return 'checkout';
    case 'popup':
      return 'popup';
    default:
      return undefined;
  }
}
