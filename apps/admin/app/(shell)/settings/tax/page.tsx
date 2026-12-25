import { redirect } from 'next/navigation';

/** The older address of the rates, until Tax settings is built here (tax section PR 1.1). */
export default function TaxPage(): never {
  redirect('/settings/tax/rates');
}
