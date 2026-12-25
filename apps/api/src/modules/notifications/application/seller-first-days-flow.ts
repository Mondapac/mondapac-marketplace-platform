import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id } from '@mondapac/shared-kernel';
import type { MailTransport } from '../../../platform/mail/mail-transport';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CatalogFacade } from '../../catalog';
import type { IdentityFacade } from '../../identity';
import type { SellersFacade } from '../../sellers';
import type { RenderedMessage } from '../domain/message-templates';
import type { NotificationsPolicy } from './ports/notifications-policy';
import type { SellerFirstDaysRepository } from './ports/seller-first-days.repository';
import type { SupportContactRepository } from './ports/support-contact.repository';

/** What the mails of a seller's first days share (seller sign-up PR 3.4). */
export interface SellerFirstDaysDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly firstDays: SellerFirstDaysRepository;
  readonly contacts: SupportContactRepository;
  readonly catalog: CatalogFacade;
  readonly sellers: SellersFacade;
  readonly identity: IdentityFacade;
  readonly transport: MailTransport;
  readonly policy: NotificationsPolicy;
  readonly clock: Clock;
}

/** The sellers of the list that may sell now; a fault throws, so nobody is taken for suspended. */
export async function sellingNow(
  deps: SellerFirstDaysDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<ReadonlySet<Id<'Seller'>>> {
  const answer = await deps.sellers.sellingEligibility(context, sellerIds);
  if (!answer.ok) throw new Error(`seller-first-days: eligibility: ${answer.error.code}`);
  return new Set(sellerIds.filter((sellerId) => answer.value.get(sellerId)?.eligible === true));
}

/** The Seller Owner's address, or null without one; a fault throws. */
export async function ownerAddress(
  deps: SellerFirstDaysDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<string | null> {
  const found = await deps.identity.contactEmailOf(context, { kind: 'seller-owner', sellerId });
  if (!found.ok) throw new Error('seller-first-days: the address could not be read');
  return found.value;
}

/** The Market's support address now, or null. */
export async function supportAddress(
  deps: SellerFirstDaysDependencies,
  context: CallContext,
): Promise<string | null> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => ok((await deps.contacts.latest(market))?.email ?? null),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('seller-first-days: the support address could not be read');
  return read.value ?? deps.policy.defaultSupportEmail(market);
}

export function sendTo(
  deps: SellerFirstDaysDependencies,
  context: CallContext,
  to: string,
  mail: RenderedMessage,
): Promise<void> {
  return deps.transport.send({
    to,
    from: deps.policy.mailSender(context.market),
    subject: mail.subject,
    text: mail.text,
    family: mail.family,
    marketId: context.market.marketId,
  });
}
