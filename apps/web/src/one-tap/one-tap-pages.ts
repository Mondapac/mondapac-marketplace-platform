// The shop pages Google's window may open on: where a guest looks at products, stores and stories.
// Written as a list of what may, so a new page is left out until somebody adds it: never the cart,
// checkout, the account and log-in pages, legal pages, the seller sign-up or a preview.
const SHOP_ROOTS: ReadonlySet<string> = new Set([
  'c',
  'p',
  's',
  'l',
  'brands',
  'browse',
  'search',
  'offers',
  'new',
  'best-sellers',
  'certified',
  'express',
  'sellers',
  'blog',
  'recipes',
]);

export function oneTapPage(pathname: string): boolean {
  const root = pathname.split('/')[1] ?? '';
  return pathname === '/' || SHOP_ROOTS.has(root);
}
