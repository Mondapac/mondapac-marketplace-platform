import type { Temporal } from '@mondapac/shared-kernel';
import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { TypedMailId } from '../../../platform/mail/texts/mail-registry';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type { SuggestionStatus as AttributeSuggestionStatus } from '../domain/attribute-value-suggestion';
import type { BrandProposalOutcome } from '../domain/events';
import { missingDetailsLink } from '../domain/missing-details-email';
import { taxCodeWords } from '../domain/product-tax-correction';
import type { SuggestionStatus as TopicSuggestionStatus } from '../domain/topic-suggestion';
import type { VariantRequestStatus } from '../domain/variant-request';

// The mails of this module to sellers (docs/modules/notifications/mail-texts.md): each function gives the
// values of one mail; its words are in platform/mail/texts/english-parts/catalog-mails.ts or are the
// ones an admin put in force (`edited`). English in every Market, as the panels; no markup. A name and
// a reason are quoted as plain text in the body, and a reason never gets into a subject.

export type SellerMail = EnglishMail;

const sellerMail = (
  id: TypedMailId,
  values: Readonly<Record<string, string>>,
  edited: EditedMailTexts,
): SellerMail => englishMail(id, null, values, edited);

/** One line of plain text: no control or format characters. */
const line = (value: string): string =>
  value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export interface BrandProposalMailFacts {
  readonly outcome: BrandProposalOutcome;
  /** The name the seller proposed. */
  readonly name: string;
  /** The listed brand the proposal was joined with (merged). */
  readonly mergedInto: string | null;
  /** The admin's reason (turned down), when one was given. */
  readonly reason: string | null;
}

/** What became of the seller's brand proposal. The subject names no brand (email standard section 8). */
export const brandProposalMail = (
  facts: BrandProposalMailFacts,
  edited: EditedMailTexts,
): SellerMail =>
  sellerMail(
    `catalog.brand-proposal.${facts.outcome}`,
    { brand: facts.name, listedBrand: facts.mergedInto ?? '', reason: facts.reason ?? '' },
    edited,
  );

export interface AttributeSuggestionMailFacts {
  readonly status: Exclude<AttributeSuggestionStatus, 'open'>;
  /** The attribute's name in the Market's default locale (its code when it has none). */
  readonly attributeName: string;
  /** What the seller asked for. */
  readonly label: string;
  /** The value now on the list, in the default locale (approved and mapped). */
  readonly optionLabel: string | null;
  /** The reviewer's words (rejected). */
  readonly reason: string | null;
}

/** What became of the seller's suggestion of an attribute value. */
export const attributeSuggestionMail = (
  facts: AttributeSuggestionMailFacts,
  edited: EditedMailTexts,
): SellerMail =>
  sellerMail(
    `catalog.attribute-suggestion.${facts.status}`,
    {
      attribute: facts.attributeName,
      value: facts.label,
      listedValue: facts.optionLabel ?? (facts.status === 'approved' ? facts.label : ''),
      reason: facts.reason ?? '',
    },
    edited,
  );

export interface TopicSuggestionMailFacts {
  readonly status: Exclude<TopicSuggestionStatus, 'open'>;
  /** What the seller asked for. */
  readonly label: string;
  /** The tag now on the list, in the default locale (approved and mapped). */
  readonly topicName: string | null;
  /** The reviewer's words (rejected). */
  readonly reason: string | null;
}

/** What became of the seller's suggestion of a tag. */
export const topicSuggestionMail = (
  facts: TopicSuggestionMailFacts,
  edited: EditedMailTexts,
): SellerMail =>
  sellerMail(
    `catalog.topic-suggestion.${facts.status}`,
    {
      tag: facts.label,
      listedTag: facts.topicName ?? facts.label,
      reason: facts.reason ?? '',
    },
    edited,
  );

export interface VariantRequestMailFacts {
  readonly status: Exclude<VariantRequestStatus, 'open'>;
  /** The product's public code. */
  readonly productCode: string;
  /** What was asked for in the Market's default locale, e.g. `Size: L`. */
  readonly described: string;
  /** The reviewer's words (declined). */
  readonly reason: string | null;
}

/** What became of the seller's request for a new variant. */
export const variantRequestMail = (
  facts: VariantRequestMailFacts,
  edited: EditedMailTexts,
): SellerMail =>
  sellerMail(
    `catalog.variant-request.${facts.status}`,
    { product: facts.productCode, variant: facts.described, reason: facts.reason ?? '' },
    edited,
  );

/**
 * "Move products" changed the category of one of the seller's products (C5a, decision 8). Only the
 * product code and the category names go in: no reason note, no admin, no id.
 */
export const categoryMoveMail = (
  facts: { readonly productCode: string; readonly fromName: string; readonly toName: string },
  edited: EditedMailTexts,
): SellerMail =>
  sellerMail(
    'catalog.category-move',
    {
      product: line(facts.productCode),
      fromCategory: line(facts.fromName),
      toCategory: line(facts.toName),
    },
    edited,
  );

/** The most products one mail lists; the rest is "and N more". */
export const MAX_TAX_CORRECTION_LINES = 50;

/**
 * An admin corrected the tax category of products of the seller (tax section PR 1.6): one mail per
 * seller and batch. The reason and the admin stay out: the reason is in the product's history.
 */
export function taxCorrectionMail(
  facts: {
    readonly products: readonly {
      readonly productCode: string;
      readonly name: string | null;
      readonly fromTaxCode: string;
      readonly toTaxCode: string;
    }[];
  },
  edited: EditedMailTexts,
): SellerMail {
  const { products } = facts;
  const shown = products.slice(0, MAX_TAX_CORRECTION_LINES).map((product) => {
    const code = line(product.productCode);
    const name = line(product.name ?? '');
    const title = name === '' ? code : `${name} (${code})`;
    return `- ${title}: from ${taxCodeWords(product.fromTaxCode)} to ${taxCodeWords(product.toTaxCode)}`;
  });
  const rest = products.length - shown.length;
  return sellerMail(
    'catalog.tax-correction',
    {
      yourProducts:
        products.length === 1 ? 'one of your products' : `${products.length} of your products`,
      products: (rest > 0 ? [...shown, `- and ${rest} more`] : shown).join('\n'),
    },
    edited,
  );
}

/**
 * The warning to the owner of Offers whose badge rests on a manufacturer certificate that is about to
 * expire (certification design 8.3, request C-6; CERT-45). No certificate number, issuer, document or
 * id goes into the mail.
 */
export const certificateExpiryMail = (
  facts: {
    readonly typeCode: string;
    /** The seller's Offers whose badge rests on the certificate. */
    readonly offers: number;
    readonly lastDay: Temporal.PlainDate;
    /** The Market zone the day is counted in (IANA id). */
    readonly zone: string;
  },
  edited: EditedMailTexts,
): SellerMail =>
  sellerMail(
    'catalog.certificate-expiry',
    {
      type: line(facts.typeCode),
      offersShow:
        facts.offers === 1 ? '1 of your offers shows' : `${facts.offers} of your offers show`,
      lastDay: line(facts.lastDay.toString()),
      zone: line(facts.zone),
    },
    edited,
  );

/** The most details listed on one product line; the rest is "and N more". */
const MAX_DETAILS_PER_LINE = 8;

/** A header-safe single line: no control character, no line break. */
const oneLine = (value: string): string =>
  value
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();

interface MissingDetailsProduct {
  readonly productName: string;
  /** English names of the missing details, in the feature set's order. */
  readonly missingLabels: readonly string[];
}

function productLine(product: MissingDetailsProduct): string {
  const labels = product.missingLabels.map(oneLine).filter((label) => label !== '');
  const shown = labels.slice(0, MAX_DETAILS_PER_LINE);
  const rest = labels.length - shown.length;
  const details = rest > 0 ? [...shown, `and ${rest} more`] : shown;
  return `- ${oneLine(product.productName)}: ${details.join(', ')}`;
}

/**
 * The "Email sellers" mail of the Missing details report (attributes package A4-4): the one mail a seller
 * gets, listing only that seller's requested products. It names products and the English names of the
 * missing details; no price, no deadline and no threat of removal (decision ت۷).
 */
export function missingDetailsMail(
  facts: {
    readonly sellerName: string | null;
    readonly products: readonly MissingDetailsProduct[];
    /** The seller panel's Products page; the mail opens it filtered to "Missing details". */
    readonly productsPage: string;
  },
  edited: EditedMailTexts,
): SellerMail {
  const count = facts.products.length;
  const name = facts.sellerName === null ? '' : oneLine(facts.sellerName);
  return sellerMail(
    'catalog.missing-details',
    {
      productsNeed: count === 1 ? '1 of your products needs' : `${count} of your products need`,
      greeting: name === '' ? 'Hi' : `Hi ${name}`,
      products: facts.products.map(productLine).join('\n'),
      productsUrl: missingDetailsLink(facts.productsPage),
    },
    edited,
  );
}
