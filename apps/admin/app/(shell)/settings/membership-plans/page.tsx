import { redirect } from 'next/navigation';

/** Seller plans are edited, published and scheduled on Memberships › Plans (plan builder PR 0.4). */
export default function MembershipPlansSettingsPage(): never {
  redirect('/memberships/plans');
}
