import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseEmailAddress } from '../../domain/email-address';
import { MAX_PASSWORD_BYTES } from '../../domain/password-policy';
import { secondFactorStepPolicy } from '../second-factor/admin-policy';
import { AdminSecondStep, type AdminSecondStepOutcome } from '../sign-in/admin-second-step';
import { SignInFlow, type SignInClient } from '../sign-in/sign-in-flow';
import type { SignInAdminDependencies, SignInAdminFailure } from './sign-in-admin.use-case';
import type { FieldProblem } from './register-customer.use-case';

export interface SignInAgentInput {
  readonly email: string;
  readonly password: string;
  readonly client: SignInClient;
}

/** Where an agent's correct password leads; never to a session, never to a mail. */
export type SignInAgentOutput = Exclude<
  AdminSecondStepOutcome,
  { readonly code: 'second-factor-enrolment-required' }
>;

export type SignInAgentFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | SignInAdminFailure;

/**
 * The agent's password step (ADR-0045 decisions 4, 5; agents A2). Rule `anonymous`. The admin
 * sequence of {@link SignInAdmin} (identity design 6.3 steps 1 to 5) for the agent population:
 * the same reservation, counters, hash and closing unit, then {@link AdminSecondStep} without the
 * enrolment mail. A correct password answers `second-factor-required` with a challenge token,
 * `second-factor.locked`, or, with no active factor, `second-factor.not-enrolled` (an agent
 * enrols when joining; a reset is an admin's act). A password alone never opens an agent
 * session. An unknown address, a wrong password and an account of another population all answer
 * `credentials.invalid`.
 */
export class SignInAgent extends UseCase<SignInAgentInput, SignInAgentOutput, SignInAgentFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-in-agent',
    rule: { kind: 'anonymous' },
  };

  readonly #flow: SignInFlow;

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignInAdminDependencies,
  ) {
    super(gate);
    const step = new AdminSecondStep({
      factors: deps.factors,
      challenges: deps.challenges,
      links: deps.links,
      throttles: deps.throttles,
      keys: deps.keys,
      outbox: deps.outbox,
      policy: deps.policy,
      ids: deps.ids,
      challengeTokens: deps.challengeTokens,
      enrolByMail: false,
    });
    this.#flow = new SignInFlow('agent', deps, null, null, null, step);
  }

  protected async handle(
    context: CallContext,
    input: SignInAgentInput,
  ): Promise<Result<SignInAgentOutput, SignInAgentFailure>> {
    const email = parseEmailAddress(input.email);
    if (!email.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    }
    if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
      return err({ code: 'validation.failed', fields: [{ path: 'password', code: 'length' }] });
    }
    const policy = secondFactorStepPolicy(this.deps.policy, context.market);
    // A Market without agent sessions offers no agent sign-in: nothing is counted or hashed.
    if (policy === null || this.deps.policy.sessionLifetime(context.market, 'agent') === null) {
      return err({ code: 'access.unavailable' });
    }
    const outcome = await this.#flow.runAdmin(context, email.value, input.password, input.client, {
      challenge: policy.challenge,
      secondFactorThrottle: policy.secondFactorThrottle,
    });
    if (!outcome.ok) {
      const code = outcome.error.code;
      if (
        code === 'link.rejected' ||
        code === 'membership.none' ||
        code === 'seller-access.suspended'
      ) {
        throw new Error(`SignInAgent: ${code} for an agent`);
      }
      return outcome as Result<SignInAgentOutput, SignInAgentFailure>;
    }
    if (outcome.value.code === 'second-factor-enrolment-required') {
      throw new Error('SignInAgent: an enrolment mail for an agent');
    }
    return outcome as Result<SignInAgentOutput, SignInAgentFailure>;
  }
}
