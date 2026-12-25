import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CertificateTypeCatalog,
  IssuerChoice,
  SellerTypeView,
  TypeWithRequirements,
} from '../application/ports/certificate-type-catalog';
import { LIVE_TYPE_STATUSES } from '../domain/registry';
import type { TypeSettings } from '../domain/seller-certificate';
import type { TypeRequirement } from '../domain/type-requirement';
import type { IssuerState } from '../domain/validity';
import {
  ELIGIBLE_ACTIVITIES_INCLUDE,
  toApplicationLimits,
  type LimitColumns,
} from './type-limit-rows';
import { REQUIREMENTS_INCLUDE, toRequirements, type RequirementRow } from './type-requirement-rows';

const MODES: readonly string[] = ['THIRD_PARTY_DOCUMENT', 'SELF_DECLARATION'];

const TYPE_INCLUDE = {
  publishedRevision: { include: { eligibleActivities: ELIGIBLE_ACTIVITIES_INCLUDE } },
} as const;
const REQUIREMENTS_VIEW_INCLUDE = {
  publishedRevision: {
    include: {
      requirements: REQUIREMENTS_INCLUDE,
      eligibleActivities: ELIGIBLE_ACTIVITIES_INCLUDE,
    },
  },
} as const;
const SELLER_VIEW_INCLUDE = {
  publishedRevision: {
    include: {
      texts: true,
      requirements: REQUIREMENTS_INCLUDE,
      eligibleActivities: ELIGIBLE_ACTIVITIES_INCLUDE,
    },
  },
} as const;

interface TypeRow {
  id: string;
  code: string;
  status: string;
  publishedRevisionId: string | null;
  publishedRevision:
    | ({
        id: string;
        verificationMode: string;
        requiresIssuerRegistry: boolean;
        requiresDocument: boolean;
        requiresExpiry: boolean;
      } & LimitColumns)
    | null;
}

/** A type with no readable published revision is a fault: reject, never drop (fail closed). */
function toSettings(row: TypeRow): TypeSettings {
  const revision = row.publishedRevision;
  if (
    revision === null ||
    revision.id !== row.publishedRevisionId ||
    !MODES.includes(revision.verificationMode) ||
    (row.status !== 'active' && row.status !== 'inactive')
  ) {
    throw new Error(`certification type ${row.code} has no readable published revision`);
  }
  return {
    typeId: row.id as Id<'CertificationType'>,
    code: row.code,
    status: row.status,
    revisionId: revision.id as Id<'CertificationTypeRevision'>,
    verificationMode: revision.verificationMode as TypeSettings['verificationMode'],
    requiresIssuerRegistry: revision.requiresIssuerRegistry,
    requiresDocument: revision.requiresDocument,
    requiresExpiry: revision.requiresExpiry,
    limits: toApplicationLimits(revision),
  };
}

/** The type as the seller's forms show it: its settings, public names, guides and requirements. */
function toView(
  row: TypeRow & {
    publishedRevision: {
      texts: readonly { locale: string; name: string; sellerGuide: string | null }[];
      requirements: readonly RequirementRow[];
    } | null;
  },
): SellerTypeView {
  const settings = toSettings(row);
  const { texts, requirements } = row.publishedRevision!;
  return {
    ...settings,
    names: Object.fromEntries(texts.map((text) => [text.locale, text.name])),
    guides: Object.fromEntries(
      texts.flatMap((text) => (text.sellerGuide === null ? [] : [[text.locale, text.sellerGuide]])),
    ),
    requirements: toRequirements(requirements),
  };
}

function toIssuer(row: {
  id: string;
  typeId: string;
  displayName: string;
  state: string;
}): IssuerChoice {
  return {
    id: row.id as Id<'Issuer'>,
    typeId: row.typeId as Id<'CertificationType'>,
    displayName: row.displayName,
    state: row.state as IssuerState,
  };
}

/**
 * {@link CertificateTypeCatalog} on the type registry tables of `certification` (data design 3.1
 * to 3.3, 3.7). Reads inside the caller's unit. A proposed, rejected or withdrawn new type (FE-091)
 * is not found here: a seller can neither see it nor add a certificate of it.
 */
export class PrismaCertificateTypeCatalog implements CertificateTypeCatalog {
  constructor(private readonly prisma: PrismaService) {}

  async typeByCode(market: MarketContext, code: string): Promise<TypeSettings | null> {
    const row = await this.prisma.tx(market).certificationType.findFirst({
      where: { marketId: market.marketId, code, status: { in: [...LIVE_TYPE_STATUSES] } },
      include: TYPE_INCLUDE,
    });
    return row === null ? null : toSettings(row);
  }

  async typeById(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
  ): Promise<TypeWithRequirements | null> {
    const row = await this.prisma.tx(market).certificationType.findFirst({
      where: { marketId: market.marketId, id: typeId, status: { in: [...LIVE_TYPE_STATUSES] } },
      include: REQUIREMENTS_VIEW_INCLUDE,
    });
    if (row === null) return null;
    const settings = toSettings(row);
    return { ...settings, requirements: toRequirements(row.publishedRevision!.requirements) };
  }

  async requirementsOfRevision(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
    revisionId: Id<'CertificationTypeRevision'>,
  ): Promise<readonly TypeRequirement[] | null> {
    const tx = this.prisma.tx(market);
    const row = await tx.certificationTypeRevision.findFirst({
      where: { marketId: market.marketId, id: revisionId, typeId },
      select: { requirements: REQUIREMENTS_INCLUDE },
    });
    if (row === null) return null;
    // A revision that eases the type is stored with its proposal and published on approval only.
    const unpublished = await tx.certificationRelaxationProposal.findFirst({
      where: {
        marketId: market.marketId,
        proposedRevisionId: revisionId,
        state: { not: 'approved' },
      },
      select: { id: true },
    });
    return unpublished === null ? toRequirements(row.requirements) : null;
  }

  async issuer(market: MarketContext, issuerId: Id<'Issuer'>): Promise<IssuerChoice | null> {
    const row = await this.prisma.tx(market).certificationIssuer.findFirst({
      where: { marketId: market.marketId, id: issuerId },
      select: { id: true, typeId: true, displayName: true, state: true },
    });
    return row === null ? null : toIssuer(row);
  }

  async activeIssuers(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
  ): Promise<readonly IssuerChoice[]> {
    const rows = await this.prisma.tx(market).certificationIssuer.findMany({
      where: { marketId: market.marketId, typeId, state: 'active' },
      select: { id: true, typeId: true, displayName: true, state: true },
      orderBy: [{ displayNameKey: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    return rows.map(toIssuer);
  }

  async activeTypes(market: MarketContext): Promise<readonly SellerTypeView[]> {
    const rows = await this.prisma.tx(market).certificationType.findMany({
      where: { marketId: market.marketId, status: 'active', publishedRevisionId: { not: null } },
      include: SELLER_VIEW_INCLUDE,
      orderBy: { code: 'asc' },
    });
    return rows.map(toView);
  }
}
