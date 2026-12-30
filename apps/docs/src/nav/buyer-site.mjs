import { groupsWithPages } from './pages-in.mjs';

// How the buyer site works, for the team. The pages of a group are the files in its folder.
export const buyerSite = groupsWithPages([
  { label: 'Find a product', icon: 'search', folder: 'buyer-site/find' },
  { label: 'Buy and receive', icon: 'receipt', folder: 'buyer-site/buy' },
  { label: 'The buyer', icon: 'user', folder: 'buyer-site/account' },
  { label: 'Content of the site', icon: 'layout', folder: 'buyer-site/content' },
]);
