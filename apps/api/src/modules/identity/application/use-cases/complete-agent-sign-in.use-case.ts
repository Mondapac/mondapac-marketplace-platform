import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AgentSessionOpenedAudit } from '../../domain/audit';
import { openSession } from '../../domain/session';
import type { AgentAccessReader } from '../ports/agent-access.reader';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SessionRepository } from '../ports/session.repository';
import type { SessionTokens } from '../ports/session-secrets';
import { secondFactorStepPolicy } from '../second-factor/admin-policy';
import {
  ChallengeCodeStep,
  type ChallengeStepDependencies,
  type ChallengeStepRefusal,
} from '../second-factor/challenge-code-step';
import { parsePresentedCode, spendCode } from '../second-factor/code-check';
import type { SignInClient } from '../sign-in/sign-in-flow';
import type { FieldProblem } from './register-customer.use-case';

export interface CompleteAgentSignInInput {
  /** The challenge's token from the answer of the password step. */
  readonly challengeToken: string;
  /** Six digits from the app, or a recovery code. */
  readonly code: string;
  readonly client: SignInClient;
}

/** A new agent session. The token goes into the cookie only, never a body or a log. */
export interface CompleteAgentSignInOutput {
  readonly code: 'signed-in';
  readonly token: string;
}

export type CompleteAgentSignInFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | ChallengeStepRefusal
  | { readonly code: 'account.disabled' }
  | { readonly code: 'agent-access.suspended' };

export interface CompleteAgentSignInDependencies extends ChallengeStepDependencies {
  readonly sessions: SessionRepository;
  readonly tokens: SessionTokens;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly agentAccess: AgentAccessReader;
}

/**
 * The agent's code step (ADR-0045 decisions 4, 5; agents A2): {@link CompleteAdminSignIn} for the
 * agent population. Rule `anonymous`: the challenge's token is not a credential. The challenge and
 * the `second-factor.account` counter are reserved before the code is checked, the code is checked
 * outside any unit, and the closing unit takes the credential lock before it spends the code.
 *
 * After the factor, a disabled account is `account.disabled` and an agent whose access is not
 * `active` (or has no access row) is `agent-access.suspended`, both read in the closing unit
 * (committed state, ADR-0018 decision 3). Otherwise an agent session opens with the Market's
 * agent lifetimes (never persistent), `identity.agent-session.opened` is written in the same unit
 * and the sign-in record names the session.
 */
export class CompleteAgentSignIn extends UseCase<
  CompleteAgentSignInInput,
  CompleteAgentSignInOutput,
  CompleteAgentSignInFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.complete-agent-sign-in',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('CompleteAgentSignIn');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CompleteAgentSignInDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CompleteAgentSignInInput,
  ): Promise<Result<CompleteAgentSignInOutput, CompleteAgentSignInFailure>> {
    const { market } = context;
    const presented = parsePresentedCode(input.code);
    if (presented === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] });
    }
    const policy = secondFactorStepPolicy(this.deps.policy, market);
    const lifetime = this.deps.policy.sessionLifetime(market, 'agent');
    if (policy === null || lifetime === null) return err({ code: 'access.unavailable' });
    const issued = this.deps.tokens.issue();

    const step: ChallengeCodeStep<{ sessionId: string }> = new ChallengeCodeStep(
      this.deps,
      {
        purpose: 'second-factor',
        population: 'agent',
        factorState: 'active',
        secretOf: (factor) => factor.state.secretCiphertext,
        spend: (factor, check, now) =>
          spendCode(this.deps.factors, market, factor.state.id, check, now),
        succeed: async ({ account, now }) => {
          // Told only after the factor (identity design 6.3 step 6).
          if (account.state.status !== 'active') {
            return { kind: 'refused', code: 'account.disabled' };
          }
          const accountId = account.state.id;
          if ((await this.deps.agentAccess.stateOf(market, accountId)) !== 'active') {
            return { kind: 'refused', code: 'agent-access.suspended' };
          }
          const session = openSession({
            id: this.deps.ids.next<'Session'>(),
            marketId: market.marketId,
            accountId,
            population: 'agent',
            sellerId: null,
            transport: 'cookie',
            device: input.client.device ?? null,
            lifetime,
            now,
          });
          await this.deps.sessions.add(market, session, issued.tokenHash);
          await this.deps.audit.record(
            context,
            AgentSessionOpenedAudit.entry(accountId, {
              after: { sessionId: session.id, boundSubjectId: accountId },
            }),
          );
          await step.record(context, input.client, accountId, 'signed-in', now, session.id);
          return { kind: 'done', value: { sessionId: session.id } };
        },
      },
      this.#logger,
    );
    const outcome = await step.run(context, input.challengeToken, presented, input.client, policy);
    if (!outcome.ok) {
      this.log('identity.agent-sign-in.refused', context, outcome.error.code);
      return err(outcome.error as CompleteAgentSignInFailure);
    }
    this.log('identity.agent-sign-in.signed-in', context, 'signed-in');
    return ok({ code: 'signed-in', token: issued.token });
  }

  /** Codes only: never the token, the code or the address (P 12.3). */
  private log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
