import { ApiProperty } from '@nestjs/swagger';
import type {
  CampaignLinksView,
  CampaignPartnerView,
} from '../application/use-cases/view-campaign-links.use-case';
import type { CampaignLinkRecord, CampaignPartnerRecord } from '../domain/campaign-link';

// Bodies of the campaign link and partner code routes (marketing plan PR 4.3).

const VERSION = 'The version it was read at.';

export class CampaignLinkCreateRequest {
  @ApiProperty({
    pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
    minLength: 3,
    maxLength: 40,
    description: 'The end of its address, /go/<slug>. Unique in the Market and never changed.',
  })
  slug!: string;
  @ApiProperty({ maxLength: 60, description: 'Where the link is used, for the admins.' })
  label!: string;
  @ApiProperty({ maxLength: 300, description: 'The page of our own site it opens, from the /.' })
  path!: string;
}

export class CampaignLinkEditRequest {
  @ApiProperty({ description: VERSION }) expectedVersion!: number;
  @ApiProperty({ maxLength: 60 }) label!: string;
  @ApiProperty({ maxLength: 300 }) path!: string;
  @ApiProperty({ description: 'Off: it still opens its page and counts nothing.' })
  active!: boolean;
}

export class CampaignPartnerAddRequest {
  @ApiProperty({
    format: 'uuid',
    description: 'A promotion of the campaign with one code for everyone (CART_CODE).',
  })
  promotionId!: string;
  @ApiProperty({ maxLength: 80 }) name!: string;
}

export class CampaignPartnerRenameRequest {
  @ApiProperty({ description: VERSION }) expectedVersion!: number;
  @ApiProperty({ maxLength: 80 }) name!: string;
}

export class CampaignLinkBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() label!: string;
  @ApiProperty() path!: string;
  @ApiProperty() active!: boolean;
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class CountedCampaignLinkBody extends CampaignLinkBody {
  @ApiProperty({ description: 'How often it was opened while it counted.' }) opens!: number;
}

export class CampaignPartnerBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class CampaignPartnerRowBody extends CampaignPartnerBody {
  @ApiProperty({ description: 'Whether its promotion is still one of the campaign.' })
  inCampaign!: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'Null: it cannot be shown.' })
  code!: string | null;
  @ApiProperty({ nullable: true, type: String }) promotionName!: string | null;
  @ApiProperty({ nullable: true, type: String }) promotionStatus!: string | null;
}

export class CampaignLinksBody {
  @ApiProperty({ description: 'False: the Market counts no links; they only open their page.' })
  counting!: boolean;
  @ApiProperty({ type: [CountedCampaignLinkBody] }) links!: CountedCampaignLinkBody[];
  @ApiProperty({
    enum: ['read', 'denied', 'off', 'unavailable'],
    description: 'read, or why the codes of the partners are not shown.',
  })
  offersState!: string;
  @ApiProperty({ type: [CampaignPartnerRowBody] }) partners!: CampaignPartnerRowBody[];
}

export class CampaignLinkOpenRequest {
  @ApiProperty({ description: 'The end of the address the visitor opened.' }) slug!: string;
  @ApiProperty({ description: 'False for a preview or a prefetch: the page only.' })
  count!: boolean;
}

export class CampaignLinkOpenBody {
  @ApiProperty({ description: 'The page of the site to go to.' }) path!: string;
  @ApiProperty({
    description: 'The opening counts, so the site may remember it for a visitor who agreed.',
  })
  counts!: boolean;
}

export class CampaignLinkCountingBody {
  @ApiProperty({
    description: 'This Market counts campaign links, so the site asks for permission.',
  })
  counting!: boolean;
}

export const campaignLinkBody = (link: CampaignLinkRecord): CampaignLinkBody => ({
  id: link.id,
  slug: link.slug,
  label: link.label,
  path: link.path,
  active: link.active,
  version: link.version,
  createdAt: link.createdAt.toString(),
});

export const campaignPartnerBody = (partner: CampaignPartnerRecord): CampaignPartnerBody => ({
  id: partner.id,
  promotionId: partner.promotionId,
  name: partner.name,
  version: partner.version,
  createdAt: partner.createdAt.toString(),
});

const partnerRow = ({ partner, inCampaign, offer }: CampaignPartnerView) => ({
  ...campaignPartnerBody(partner),
  inCampaign,
  code: offer?.code ?? null,
  promotionName: offer?.name ?? null,
  promotionStatus: offer?.status ?? null,
});

export const campaignLinksBody = (view: CampaignLinksView): CampaignLinksBody => ({
  counting: view.counting,
  links: view.links.map(({ link, opens }) => ({ ...campaignLinkBody(link), opens })),
  offersState: view.offersState,
  partners: view.partners.map(partnerRow),
});
