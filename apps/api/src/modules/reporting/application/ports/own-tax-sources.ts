import type { CallContext } from '@mondapac/shared-kernel';
import type {
  OwnCostClaimsFrom,
  OwnRegistration,
  OwnTaxTopic,
  RegistrationLimit,
} from '../../domain/own-tax-report';

/** What the tax report asks of other modules. Every read opens a unit of its own, so never inside one. */
export interface OwnTaxSources {
  /** Mondapac's recorded statuses, the oldest first. Throws when `tax` cannot answer. */
  registrations(context: CallContext): Promise<readonly OwnRegistration[]>;
  /** What the tax adviser has confirmed. Throws when `tax` cannot answer. */
  openTopics(context: CallContext): Promise<ReadonlySet<OwnTaxTopic>>;
  /** The limit to register; null: the Market has none. Throws when it cannot be read. */
  registrationLimit(context: CallContext): Promise<RegistrationLimit | null>;
  /** Whether the tax in Mondapac's costs is claimed back, the oldest first. Throws as above. */
  costClaims(context: CallContext): Promise<readonly OwnCostClaimsFrom[]>;
  /** The month (1 to 12) the tax year starts in; null: the Market names none. Throws as above. */
  taxYearMonth(context: CallContext): Promise<number | null>;
  /** The period a report opens on. */
  reportPeriod(context: CallContext): Promise<'month' | 'quarter'>;
}

export const OWN_TAX_SOURCES = Symbol('reporting.OwnTaxSources');
