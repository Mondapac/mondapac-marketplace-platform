import 'server-only';
import {
  SHOP_POINTS_PATH,
  SHOP_POINTS_PERMISSION,
  type OwnShopPoints,
} from '../extra-points/types.ts';
import { shownPage } from './shown-page.ts';

/**
 * Extra points is hidden while shops cannot give any, except for a store that still has them turned
 * on: it can always turn them off.
 */
const page = shownPage({
  permission: SHOP_POINTS_PERMISSION,
  path: SHOP_POINTS_PATH,
  shown: (body) => {
    const { open, terms } = (body ?? {}) as Partial<OwnShopPoints>;
    return typeof open === 'boolean' ? open || (terms?.perMajor ?? 0) > 0 : undefined;
  },
});

export const withExtraPoints = page.inSession;
export const forgetExtraPoints = page.forget;
