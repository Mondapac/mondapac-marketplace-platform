import { redirect } from 'next/navigation';
import { isSocialOutcome } from '../../../../src/storefront/social-outcomes.ts';

/**
 * The Market's customer sign-in link (identity.links.targets.customer.sign-in), which mails such
 * as "you already have an account" use: signed out, /account shows the log-in form. A Google
 * outcome (`?social=`, the API's callback target) crosses to /account; nothing else does.
 */
export function GET(request: Request): never {
  const social = new URL(request.url).searchParams.get('social');
  redirect(isSocialOutcome(social) ? `/account?social=${social}` : '/account');
}
