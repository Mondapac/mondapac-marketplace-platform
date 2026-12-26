import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { FriendInvite, FriendInviteUnread } from '../../../../../src/invite/friend-invite.tsx';
import { FRIEND_CODE_SHAPE } from '../../../../../src/invite/friend-offer.ts';
import { pageMetadata, seoDescription } from '../../../../../src/seo/metadata.ts';
import { loadFriendOffer } from '../../../../../src/storefront/source.ts';

// A friend's invite link (marketing plan PR 3.4): what the invite gives and the way to an account.
// It names nobody: whose code it is, and whether it is one at all, is answered to no visitor. While
// no program is on, the link leads to the home page with a note; while the API does not answer, the
// page stays at the link's own address and says to try again, so a good link is not given up. Never indexed, and the address,
// which holds the friend's code, goes to no other site.

interface Props {
  readonly params: Promise<{ code: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const [t, store] = await Promise.all([getTranslations('invite'), getTranslations('store')]);
  const base = await pageMetadata({
    name: t('friend.title', { store: store('title') }),
    description: await seoDescription('home'),
    path: '/',
    noindex: true,
  });
  // No canonical or og:url: they would print the code.
  return { ...base, alternates: undefined, openGraph: undefined, referrer: 'no-referrer' };
}

export default async function FriendInvitePage({ params }: Props) {
  const { code } = await params;
  const offer = FRIEND_CODE_SHAPE.test(code) ? await loadFriendOffer() : 'none';
  if (offer === 'none') redirect('/?invite=invalid');
  if (offer === 'unreadable') return <FriendInviteUnread />;
  return <FriendInvite code={code} offer={offer} />;
}
