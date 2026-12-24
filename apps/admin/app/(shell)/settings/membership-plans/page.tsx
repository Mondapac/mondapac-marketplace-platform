import { redirect } from 'next/navigation';
import { PLANS_HREF } from '../../../../src/memberships/builder/types.ts';

/** Seller plans are edited, published and scheduled on Memberships › Plans (plan builder PR 0.4). */
export default function MembershipPlansSettingsPage() {
  redirect(PLANS_HREF);
}
