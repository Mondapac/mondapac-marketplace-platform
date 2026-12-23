// A public answer of `GET storefront/mega-menu` with one item of every kind, for the specs.
export const MENU_MARKET = 'AU';
export const MEDIA = 'https://media.example';
export const PRODUCT = '0b5e1c3a-0000-4000-8000-00000000000a';
export const PHOTO = '0b5e1c3a-0000-4000-8000-00000000000b';
const PICTURE = '0b5e1c3a-0000-4000-8000-00000000000c';
export const LIBRARY_PATH = `/storefront/slide-images/${MENU_MARKET}/${PICTURE}/desktop`;

const link = (id: string, label: string, href: string, more: object = {}) => ({
  id,
  label,
  href,
  newTab: false,
  external: false,
  ...more,
});

export const MENU_BODY = {
  variesByPage: false,
  menu: {
    id: '0b5e1c3a-0000-4000-8000-000000000001',
    version: 3,
    language: null,
    items: [
      {
        id: 'bbq',
        label: 'Weekend barbecue',
        link: { href: '/l/weekend-barbecue', newTab: false, external: false },
        panel: {
          kind: 'columns',
          columns: [
            {
              id: 'grill',
              title: 'For the grill',
              href: '/c/meat',
              links: [link('steaks', 'Steaks', '/c/steaks'), link('mince', 'Mince', '/c/mince')],
            },
            {
              id: 'plan',
              title: 'Plan it',
              href: null,
              links: [
                link('guide', 'Barbecue guide', 'https://example.com/guide', {
                  newTab: true,
                  external: true,
                }),
              ],
            },
          ],
          banner: {
            ...link('ad', 'Shop now', '/offers'),
            title: 'Marinated meats',
            text: 'Ready for the grill',
            image: { kind: 'library', path: LIBRARY_PATH, alt: 'Skewers on a grill' },
          },
        },
      },
      {
        id: 'shop',
        label: 'Shop by category',
        link: null,
        panel: {
          kind: 'tiles',
          tiles: [
            { ...link('t1', 'Meat', '/c/meat'), image: null },
            {
              ...link('t2', 'Dates', `/p/dates-${PRODUCT}`),
              image: { kind: 'product', productId: PRODUCT, imageId: PHOTO },
            },
          ],
        },
      },
      {
        id: 'sellers',
        label: 'Our sellers',
        link: { href: '/sellers', newTab: false, external: false },
        panel: { kind: 'list', links: [link('all', 'Sell with us', '/sell')] },
      },
      {
        id: 'offers',
        label: 'Offers',
        link: { href: '/offers', newTab: false, external: false },
        panel: null,
      },
    ],
  },
};
