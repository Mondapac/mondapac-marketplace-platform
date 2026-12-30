// The Seller guide. `icon` is the one the seller panel shows for the group (apps/seller/src/nav.ts).
const pages = (folder, names) => names.map((name) => `seller/${folder}/${name}`);

export const seller = [
  {
    label: 'Get started',
    icon: 'briefcase',
    items: pages('get-started', [
      'create-account',
      'waiting-list',
      'setup-steps',
      'submit',
      'first-day',
      'seller-panel',
    ]),
  },
  {
    label: 'Sales',
    icon: 'clipboard',
    items: pages('sales', [
      'tasks',
      'orders',
      'order-details',
      'reject-or-unavailable',
      'packing-slips',
      'invoices',
      'pickup',
    ]),
  },
  {
    label: 'Catalogue',
    icon: 'store',
    items: pages('catalogue', [
      'products',
      'add-a-product',
      'offers',
      'prices',
      'stock',
      'edit-many-offers',
      'import',
      'assistant',
    ]),
  },
  {
    label: 'Marketing',
    icon: 'tag',
    items: pages('marketing', [
      'discounts',
      'campaigns',
      'invite-customers',
      'exclusive-perks',
      'extra-points',
      'refer-a-seller',
    ]),
  },
  {
    label: 'Requests',
    icon: 'inbox',
    items: pages('requests', ['category-proposals', 'suggestions']),
  },
  { label: 'Customers', icon: 'users', items: pages('customers', ['customers', 'reviews']) },
  {
    label: 'Accounting',
    icon: 'wallet',
    items: pages('accounting', [
      'performance',
      'earnings',
      'commission-invoices',
      'payout-account',
      'gst-status',
      'gst-registration-limit',
    ]),
  },
  {
    label: 'Settings',
    icon: 'sliders',
    items: pages('settings', [
      'store-profile',
      'store-hours',
      'stock-locations',
      'order-alerts',
      'team',
      'certificates',
      'seller-terms',
      'gst-status',
      'profile-and-security',
    ]),
  },
];
