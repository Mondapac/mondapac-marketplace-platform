import { groupsWithPages } from './pages-in.mjs';

// The pages of a group are the files in its folder: a new page needs no line here.
export const buyer = groupsWithPages([
  { label: 'Your account', icon: 'user', folder: 'buyer/account' },
]);
