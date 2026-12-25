import type { ApiFailure } from '../api/client.ts';
import type { PromotionStatus } from '../promotions/types.ts';
import { campaignPath } from './types.ts';

// The links and partner codes of a campaign as the API answers them (marketing plan PR 4.3).

/** The most links of one campaign, and the lengths of their texts (the API's limits). */
export const MAX_LINKS = 50;
export const MAX_SLUG = 40;
export const MAX_LINK_LABEL = 60;
export const MAX_LINK_PAGE = 300;
export const MAX_PARTNER_NAME = 80;

export interface CampaignLink {
  readonly id: string;
  /** The end of its address, `/go/<slug>`; never changed. */
  readonly slug: string;
  readonly label: string;
  /** The page of the site it opens. */
  readonly path: string;
  readonly active: boolean;
  readonly version: number;
  readonly createdAt: string;
  readonly opens: number;
}

export interface CampaignPartner {
  readonly id: string;
  readonly promotionId: string;
  readonly name: string;
  readonly version: number;
  readonly createdAt: string;
  readonly inCampaign: boolean;
  /** Null, like the two under it: the promotion cannot be shown. */
  readonly code: string | null;
  readonly promotionName: string | null;
  readonly promotionStatus: PromotionStatus | null;
}

export interface CampaignLinks {
  /** False: this Market counts no links; they only open their page. */
  readonly counting: boolean;
  readonly links: readonly CampaignLink[];
  /** Why the codes are not shown, when they are not. */
  readonly offersState: 'read' | 'denied' | 'off' | 'unavailable';
  readonly partners: readonly CampaignPartner[];
}

export const campaignLinksPath = (campaignId: string) => `${campaignPath(campaignId)}/links`;
export const campaignPartnersPath = (campaignId: string) => `${campaignPath(campaignId)}/partners`;
export const linkPath = (id: string) => `marketing/admin/campaign-links/${id}`;
export const partnerPath = (id: string) => `marketing/admin/campaign-partners/${id}`;

/** How the panel words a refused change: one message id per answer of the API. */
export type LinkProblem =
  | 'network'
  | 'denied'
  | 'changed'
  | 'link-taken'
  | 'partner-taken'
  | 'in-use'
  | 'promotions-off'
  | 'promotions-unavailable'
  | 'too-many'
  | 'slug'
  | 'label'
  | 'path'
  | 'name'
  | 'code'
  | 'generic';

const BY_CODE: Readonly<Record<string, LinkProblem>> = {
  network: 'network',
  'marketing.changed': 'changed',
  'marketing.invalid-state': 'changed',
  'marketing.not-found': 'changed',
  'marketing.link-taken': 'link-taken',
  'marketing.partner-taken': 'partner-taken',
  'marketing.in-use': 'in-use',
  'marketing.promotions-off': 'promotions-off',
  'marketing.promotions-unavailable': 'promotions-unavailable',
};
const BY_FIELD: Readonly<Record<string, LinkProblem>> = {
  slug: 'slug',
  label: 'label',
  path: 'path',
  name: 'name',
  promotionId: 'code',
};

export function problemOfLink(failure: ApiFailure): LinkProblem {
  const field = failure.details?.fields?.[0];
  if (field?.code === 'too-many') return 'too-many';
  return (
    (field === undefined ? undefined : BY_FIELD[field.path]) ??
    BY_CODE[failure.code] ??
    (failure.status === 403 ? 'denied' : 'generic')
  );
}

/** The page as the API wants it: an address copied from our own site loses its origin. */
export function pageOf(text: string, siteOrigin: string | null): string {
  const typed = text.trim();
  if (siteOrigin === null || !typed.startsWith(siteOrigin)) return typed;
  const rest = typed.slice(siteOrigin.length);
  if (rest === '') return '/';
  return rest.startsWith('/') ? rest : typed;
}
