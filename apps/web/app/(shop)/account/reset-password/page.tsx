import { ResetPassword } from '../../../../src/account/reset-password.tsx';

// The page a customer's reset mail links to (identity.links.targets.customer.reset-password in
// config/markets/<ID>.json, the token in the fragment). Out of the index, as every /account page
// (the account layout's metadata).
export default function ResetPasswordPage() {
  return <ResetPassword />;
}
