import { ConfirmEmailChange } from '../../../../src/account/confirm-email-change.tsx';

// The page the link mailed to a new sign-in email opens (identity.links.targets.customer.
// confirm-email-change in config/markets/<ID>.json, the token in the fragment). Out of the index,
// as every /account page (the account layout's metadata).
export default function ConfirmEmailChangePage() {
  return <ConfirmEmailChange />;
}
