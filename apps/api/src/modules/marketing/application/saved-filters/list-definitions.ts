import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import { MARKETING_CAMPAIGN_MANAGE, MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import {
  CAMPAIGN_FILTER_KEYS,
  CAMPAIGN_LIST_VIEWS,
  readCampaignSelector,
} from '../campaign-list-flow';
import { CAMPAIGN_SORTS } from '../ports/campaign.repository';

// The admin Campaigns list registers with `lists` so it has saved filters through the generic
// routes. The selector keys go through the list's own reading, so a saved value is one the list
// accepts. Sharing with everyone needs the key that manages campaigns.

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

export const MARKETING_LISTS: readonly ListDefinition[] = [CAMPAIGNS];
