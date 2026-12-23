import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_DEVICES_PER_READ,
  pushDeviceEdge,
  splitByAccess,
  type PushDeviceDependencies,
} from '../push-device-flow';

/** Whose access may have changed: one member, or everyone of one seller. */
export type PushAccessScope =
  | { readonly by: 'account'; readonly accountId: Id<'Account'> }
  | { readonly by: 'seller'; readonly sellerId: Id<'Seller'> };

export type DropPushDevicesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

/**
 * Deletes the phones of members who may no longer be told about the seller's orders (Web Push,
 * panel sound phase 2; Hassan): after a sign-out, a removal from the team, a changed role or
 * password, a suspended seller. It does not trust the event for who lost what: it asks identity
 * about each device now, so a repeated or late event deletes nothing it should not. Rule `system`.
 * Every send asks the same question first, so a phone is silent from the moment access ends, even
 * before this has run.
 */
export class DropPushDevicesWithoutAccess extends UseCase<
  { readonly scope: PushAccessScope },
  { readonly removed: number },
  DropPushDevicesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.drop-push-devices-without-access',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('DropPushDevicesWithoutAccess');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { scope }: { readonly scope: PushAccessScope },
  ): Promise<Result<{ readonly removed: number }, DropPushDevicesFailure>> {
    const { market } = context;
    const edge = pushDeviceEdge(this.deps.clock);
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          scope.by === 'account'
            ? await this.deps.devices.ofAccount(market, scope.accountId, edge)
            : await this.deps.devices.ofSellers(
                market,
                [scope.sellerId],
                edge,
                MAX_DEVICES_PER_READ,
              ),
        ),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const split = await splitByAccess(this.deps, context, read.value);
    if (split === null) return err({ code: 'access.unavailable' });
    if (split.refused.length === 0) return ok({ removed: 0 });
    const removed = await this.deps.unitOfWork.run(market, async () =>
      ok(await this.deps.devices.remove(market, split.refused)),
    );
    if (!removed.ok) return removed;
    this.#logger.log({
      msg: 'notifications.push-devices-dropped',
      scope: scope.by,
      removed: removed.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ removed: removed.value });
  }
}
