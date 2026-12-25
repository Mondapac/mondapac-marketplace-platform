import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  MARKETING_CAMPAIGN_MANAGE,
  MARKETING_CAMPAIGN_VIEW,
  MARKETING_SELLER_REFERRAL_MANAGE,
  MARKETING_SELLER_REFERRAL_VIEW,
} from '../../contracts/permissions';
import {
  CAMPAIGN_FILTER_KEYS,
  CAMPAIGN_LIST_VIEWS,
  readCampaignSelector,
} from '../campaign-list-flow';
import { CAMPAIGN_SORTS } from '../ports/campaign.repository';
import { SHOP_REFERRAL_SORTS } from '../ports/seller-referral.repository';
import {
  SHOP_REFERRAL_FILTER_KEYS,
  SHOP_REFERRAL_VIEWS,
  readShopReferralSelector,
} from '../shop-referral-list-flow';

// The admin lists of marketing register with `lists` so they have saved filters through the generic
// routes. The selector keys go through the list's own reading, so a saved value is one the list
// accepts. Sharing with everyone needs the key that manages them.

const joined = (values: readonly string[]) => (values.length === 0 ? null : values.join(','));

const CAMPAIGNS: ListDefinition = {
  listKey: 'admin.marketing.campaigns',
  population: 'admin',
  viewKey: MARKETING_CAMPAIGN_VIEW.key,
  shareKey: MARKETING_CAMPAIGN_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: CAMPAIGN_LIST_VIEWS,
    filterKeys: CAMPAIGN_FILTER_KEYS,
    sorts: CAMPAIGN_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readCampaignSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          goal: joined(selector.goals),
          kind: joined(selector.kinds),
          occasion: selector.occasion,
        }),
      };
    },
  }),
};

const SHOP_REFERRALS: ListDefinition = {
  listKey: 'admin.marketing.seller-referrals',
  population: 'admin',
  viewKey: MARKETING_SELLER_REFERRAL_VIEW.key,
  shareKey: MARKETING_SELLER_REFERRAL_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: SHOP_REFERRAL_VIEWS,
    filterKeys: SHOP_REFERRAL_FILTER_KEYS,
    sorts: SHOP_REFERRAL_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readShopReferralSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          reason: joined(selector.reasons),
          refusal: joined(selector.refusals),
          shop: selector.shop,
        }),
      };
    },
  }),
};

export const MARKETING_LISTS: readonly ListDefinition[] = [CAMPAIGNS, SHOP_REFERRALS];
