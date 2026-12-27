import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CreditBooksReport } from '../../contracts/wallet-money-check.facade';
import { compareBooks } from '../reconcile-flow';
import type { WalletDependencies } from '../wallet-dependencies';

/**
 * `wallet.compare-books` (accounting 1.4): the store credit books against themselves, for the nightly
 * money checks. Like `wallet.reconcile-wallet` without its notice. Rule `system`.
 */
export class CompareWalletBooks extends UseCase<
  { readonly deadline: Temporal.Instant },
  CreditBooksReport,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.compare-books',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { deadline }: { readonly deadline: Temporal.Instant },
  ) {
    const report = await compareBooks(this.deps, context, deadline);
    if (!report.ok) return report;
    const { mismatches, journalsRead, complete, readError } = report.value;
    const late = Temporal.Instant.compare(this.deps.clock.now(), deadline) >= 0;
    const why: CreditBooksReport['stopped'] =
      readError !== null ? 'unreadable' : late ? 'out-of-time' : 'too-many';
    const whole = complete && readError === null;
    return ok({
      currency: this.deps.policy.settings(context.market)?.currency ?? null,
      mismatches,
      journalsRead,
      complete: whole,
      stopped: whole ? null : why,
    });
  }
}
