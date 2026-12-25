import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { TypeSettings } from '../../domain/seller-certificate';
import type { TypeRequirement } from '../../domain/type-requirement';
import type { IssuerState } from '../../domain/validity';

/** An issuer of the registry as a seller picks it (data design 3.7): public name and state. */
export interface IssuerChoice {
  readonly id: Id<'Issuer'>;
  readonly typeId: Id<'CertificationType'>;
  readonly displayName: string;
  readonly state: IssuerState;
}

/** A type with its published revision's settings and what that revision asks. */
export interface TypeWithRequirements extends TypeSettings {
  /** In the order shown; none for a revision saved before requirements existed. */
  readonly requirements: readonly TypeRequirement[];
}

/** A type of the Market with the settings of its published revision and its public names. */
export interface SellerTypeView extends TypeWithRequirements {
  /** The public name per locale of the published revision. */
  readonly names: Readonly<Record<string, string>>;
  /** The seller guide per locale that has one. */
  readonly guides: Readonly<Record<string, string>>;
}

/**
 * What the seller side reads of the registry: a type by code or id with its published revision's
 * settings, and the issuers of a type. Runs in the open unit of the caller; the Market comes from
 * the `MarketContext` only. A type with no published revision is a fault and rejects (fail closed).
 */
export interface CertificateTypeCatalog {
  typeByCode(market: MarketContext, code: string): Promise<TypeSettings | null>;
  typeById(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
  ): Promise<TypeWithRequirements | null>;
  /**
   * The requirements of a revision of the type that is or once was published; null for any other
   * id: unknown, of another type or Market, or a proposal no second admin approved.
   */
  requirementsOfRevision(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
    revisionId: Id<'CertificationTypeRevision'>,
  ): Promise<readonly TypeRequirement[] | null>;
  /** The issuer, whatever its state; null when unknown in this Market. */
  issuer(market: MarketContext, issuerId: Id<'Issuer'>): Promise<IssuerChoice | null>;
  /** The `active` issuers of a type, by name. */
  activeIssuers(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
  ): Promise<readonly IssuerChoice[]>;
  /** The active types with their form settings and names, guides and requirements, by code. */
  activeTypes(market: MarketContext): Promise<readonly SellerTypeView[]>;
}

export const CERTIFICATE_TYPE_CATALOG = Symbol('CERTIFICATION_CERTIFICATE_TYPE_CATALOG');
