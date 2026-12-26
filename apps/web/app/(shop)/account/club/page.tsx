import { notFound } from 'next/navigation';
import { cache } from 'react';
import { AccountArea } from '../../../../src/account/account-area.tsx';
import { ClubPage } from '../../../../src/account/club/club-page.tsx';
import { accountMetadata } from '../../../../src/seo/metadata.ts';
import { loadAccount, loadHasClub } from '../../../../src/storefront/source.ts';

// Outside `(member)`: that layout draws nothing on the server until the session is read, so a
// notFound() below it would still answer HTTP 200.

// One read serves the title and the page.
const hasClub = cache(loadHasClub);

export async function generateMetadata() {
  // A signed-out visitor gets the log-in page here, club or not: its title does not tell.
  return accountMetadata((await hasClub()) === true ? 'club' : 'overview', '/account/club');
}

export default async function AccountClubPage() {
  if ((await hasClub()) === false) notFound();
  return (
    <AccountArea source={await loadAccount()}>
      <ClubPage />
    </AccountArea>
  );
}
