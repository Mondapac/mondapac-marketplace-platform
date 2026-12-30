import { groupsWithPages } from './pages-in.mjs';

// The pages of a group are the files in its folder: a new page needs no line here.
export const buyer = groupsWithPages([
  { label: 'Find and buy', icon: 'search', folder: 'buyer/find-and-buy' },
  { label: 'After you buy', icon: 'package', folder: 'buyer/after-you-buy' },
  { label: 'Your account', icon: 'user', folder: 'buyer/account' },
  { label: 'Offers, points and reviews', icon: 'star', folder: 'buyer/more' },
]);
