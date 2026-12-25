import type { CallContext } from '@mondapac/shared-kernel';

/** Which buyer sign-in providers the server is set up for (identity answers it). */
export interface SignInProviderReadiness {
  /**
   * The names of the providers the server holds the keys of and the Market a redirect URI for,
   * whatever their switches; null when it cannot be told.
   */
  ready(context: CallContext): Promise<readonly string[] | null>;
}
