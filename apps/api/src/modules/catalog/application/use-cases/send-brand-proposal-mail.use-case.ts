import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BrandState } from '../../domain/brand';
import { BRAND_PROPOSAL_OUTCOMES, type BrandProposalOutcome } from '../../domain/events';
import { brandProposalMail, type BrandProposalMailFacts } from '../seller-mails';
import type { BrandRepository } from '../ports/brand.repository';
import type { OfferOwnerContact, OfferOwnerMailSettings } from '../ports/offer-owner-notices';

export interface SendBrandProposalMailInput {
  readonly delivery: EventDelivery;
  readonly brandId: string;
  readonly sellerId: string;
  readonly outcome: string;
}

export type SendBrandProposalMailOutput =
  | { readonly code: 'brand-proposal-mail.sent' }
  | {
      readonly code: 'brand-proposal-mail.skipped';
      readonly reason: 'decision.gone' | 'recipient.none';
    }
  | { readonly code: 'brand-proposal-mail.already-handled' };

export type SendBrandProposalMailFailure = { readonly code: 'access.denied' };

export interface SendBrandProposalMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly ownerContacts: OfferOwnerContact;
  readonly mailTransport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailSettings: OfferOwnerMailSettings;
}

const logger = new Logger('SendBrandProposalMail');

/**
 * Whether the brand still stands as the decision left it: approved and active, turned down and
 * archived without a merge, or merged. A later decision (an approved brand archived since, say)
 * makes this mail stale: the later one has its own.
 */
function stillAsDecided(brand: BrandState, outcome: BrandProposalOutcome): boolean {
  if (outcome === 'approved') return brand.status === 'active';
  if (outcome === 'merged') return brand.status === 'archived' && brand.mergedIntoId !== null;
  return brand.status === 'archived' && brand.mergedIntoId === null;
}

/**
 * `catalog.send-brand-proposal-mail` (brands v2 phase 4): the mail that tells a seller what became
 * of their brand proposal. Rule `system`, from catalog's subscription to its own
 * `catalog.brand-proposal-decided.v1`; the Market is the envelope's. As certification's decision
 * mail: a read-only unit loads the brand (and the listed brand a merge joined it with), the Seller
 * Owner's address comes through `identity`'s contact point (none: skipped), the mail is sent
 * outside any unit, then `runOnce` marks the delivery; a crash in between sends it again (at least
 * once). The brand's name, the reason and the address never reach a log line.
 */
export class SendBrandProposalMail extends UseCase<
  SendBrandProposalMailInput,
  SendBrandProposalMailOutput,
  SendBrandProposalMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.send-brand-proposal-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendBrandProposalMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendBrandProposalMailInput,
  ): Promise<Result<SendBrandProposalMailOutput, SendBrandProposalMailFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const brandId = parseId<'Brand'>(input.brandId);
    const sellerId = parseId<'Seller'>(input.sellerId);
    const outcome = BRAND_PROPOSAL_OUTCOMES.find((known) => known === input.outcome);
    if (!brandId.ok || !sellerId.ok || outcome === undefined) {
      throw new Error('brand-proposal-mail: the event holds a bad value');
    }

    const loaded = await deps.unitOfWork.run(
      market,
      async (): Promise<Result<BrandProposalMailFacts | null, never>> => {
        const brand = await deps.brands.findById(market, brandId.value);
        if (
          brand === null ||
          brand.state.proposedBySellerId !== sellerId.value ||
          !stillAsDecided(brand.state, outcome)
        ) {
          return ok(null);
        }
        let mergedInto: string | null = null;
        if (outcome === 'merged' && brand.state.mergedIntoId !== null) {
          const target = await deps.brands.findById(market, brand.state.mergedIntoId);
          if (target === null) return ok(null);
          mergedInto = target.state.name;
        }
        return ok({
          outcome,
          name: brand.state.name,
          mergedInto,
          reason: outcome === 'turned-down' ? brand.state.archiveReason : null,
        });
      },
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('brand-proposal-mail: the read unit failed');
    const facts = loaded.value;

    let skipped: 'decision.gone' | 'recipient.none' | null = null;
    if (facts === null) {
      skipped = 'decision.gone';
    } else {
      const to = await deps.ownerContacts.emailOf(context, sellerId.value);
      if (to === null) skipped = 'recipient.none';
      else {
        const edited = await deps.mailTexts.inForce(market);
        const mail = brandProposalMail(facts, edited);
        await deps.mailTransport.send({
          ...mail,
          to,
          from: deps.mailSettings.sender(market),
          marketId: market.marketId,
        });
      }
    }

    const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('brand-proposal-mail: the inbox unit failed');
    const output: SendBrandProposalMailOutput = !marked.value.handled
      ? { code: 'brand-proposal-mail.already-handled' }
      : skipped !== null
        ? { code: 'brand-proposal-mail.skipped', reason: skipped }
        : { code: 'brand-proposal-mail.sent' };
    // Ids and codes only: never an address, a name or a reason.
    logger.log({
      msg: `catalog.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      outcome,
      brandId: input.brandId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }
}
