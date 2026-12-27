import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type {
  AdminConsentChange,
  AdminConsentHistoryRequest,
  AdminConsentState,
  AdminCustomerConsent,
  CustomerConsentFailure,
} from '../contracts/customer-consent.facade';
import { kindsOf, MARKETING_CHANNELS, type MarketingChannel } from '../domain/marketing-consent';
import type { LegalDependencies } from './legal-dependencies';
import type { BuyerTermsRepository } from './ports/buyer-terms.repository';

// The admin's reads of one customer's marketing consent (customers management phase 2b): the
// current state of every channel and the history of changes with their source. Read only. A
// platform admin not acting as anyone; the gate checks `legal.customer-consent.view`.

type Dependencies = Pick<LegalDependencies, 'unitOfWork' | 'consents'>;

export interface AdminConsentDependencies extends Dependencies {
  readonly buyerTerms: BuyerTermsRepository;
}

/** The largest page an admin's read answers (an export reads 10,000 and one more). */
const MAX_WINDOW = 10_001;

const isChannel = (value: string): value is MarketingChannel =>
  (MARKETING_CHANNELS as readonly string[]).includes(value);

export async function readAdminCustomerConsent(
  deps: AdminConsentDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<AdminCustomerConsent, CustomerConsentFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const states: AdminConsentState[] = [];
      for (const channel of MARKETING_CHANNELS) {
        const record = await deps.consents.find(context.market, accountId, channel);
        // Notifications on a device are off in most Markets: named only once the customer chose.
        if (record === null && channel !== 'email') continue;
        states.push({
          channel,
          granted: record?.granted ?? false,
          source: record?.source ?? null,
          kinds: kindsOf(record),
          changedAt: record?.changedAt.toString() ?? null,
        });
      }
      const terms = await deps.buyerTerms.latestOf(context.market, accountId);
      return ok({
        channels: states,
        terms:
          terms === null
            ? null
            : {
                versionNo: terms.versionNo,
                act: terms.act,
                acceptedAt: terms.acceptedAt.toString(),
              },
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  return ok(read.value);
}

export async function readAdminConsentHistory(
  deps: Dependencies,
  context: CallContext,
  request: AdminConsentHistoryRequest,
): Promise<
  Result<
    { readonly rows: readonly AdminConsentChange[]; readonly total: number | null },
    CustomerConsentFailure
  >
> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  // A channel legal does not know has no changes; it never widens the read.
  const channels = request.channels === null ? null : request.channels.filter(isChannel);
  const window = {
    offset: Math.max(request.window.offset, 0),
    limit: Math.min(Math.max(request.window.limit, 0), MAX_WINDOW),
  };
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const rows = await deps.consents.changesOf(
        context.market,
        request.accountId,
        channels,
        request.direction,
        window,
      );
      const total = request.withTotal
        ? await deps.consents.countChangesOf(context.market, request.accountId, channels)
        : null;
      return ok({ rows, total });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  return ok({
    rows: read.value.rows.map((row) => ({
      channel: row.channel,
      granted: row.granted,
      source: row.source,
      kinds: kindsOf(row),
      wording: row.wording,
      occurredAt: row.occurredAt.toString(),
    })),
    total: read.value.total,
  });
}
