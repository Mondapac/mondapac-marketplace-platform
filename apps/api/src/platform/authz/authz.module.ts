import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { PERMISSION_KEY_LOOKUP } from '../events/outbox-writer';
import { MarketRegistry } from '../market-config/market-registry';
import { AUTHORISATION_CHECK, type AuthorisationCheck } from './authorisation-check';
import { PermissionRegistry } from './permission-registry';
import { StepUpActionRegistry } from './step-up-registry';
import {
  StepUpGuard,
  STEP_UP_CHECK,
  STEP_UP_CONSUMER,
  STEP_UP_CONSUMER_SOURCE,
  STEP_UP_SOURCE,
  type StepUpCheck,
  type StepUpProofConsumer,
} from './step-up.guard';
import { createUseCaseGate } from './use-case-gate';
import { USE_CASE_GATE } from './use-case-gate.token';
import { JOB_CALL_CONTEXTS, type JobCallContexts } from './job-identity';
import { IdentityLiveAdminCheck, LIVE_ADMIN_CHECK, type LiveAdminCheck } from './live-admin-check';

/**
 * The access-rule mechanism (identity design 5.2; platform-foundations design 6). Global, like
 * the other platform runtime modules: every module's use cases take the gate through
 * {@link USE_CASE_GATE}. This provider is the only place a running process builds a gate (M1).
 *
 * From identity slice 2 the gate is built with identity's `AuthorisationCheck`, required at
 * start in both roles (foundations 6.3 row 1): `app.module.ts` passes the module that provides
 * and exports {@link AUTHORISATION_CHECK} (identity's), so `platform/` imports no module
 * (ADR-0018 decision 4), and a graph without it fails boot with Nest's unknown-dependency
 * error. `platform/` ships no fallback.
 *
 * From identity slice 8a-1 it also holds the {@link PermissionRegistry} (foundations 6.1), into
 * which every module pushes its catalogue at bootstrap, and binds it as the
 * `PERMISSION_KEY_LOOKUP` of the outbox and audit writers in place of the fail-closed
 * `NO_PERMISSION_KEYS` (platform-audit.md 14, Ali's condition 2).
 */
@Module({})
export class AuthzModule {
  static register(authorisationProvider: Type): DynamicModule {
    return {
      module: AuthzModule,
      global: true,
      imports: [authorisationProvider],
      providers: [
        // One registry per process, with the checked-in retired list; Nest calls its
        // `onApplicationBootstrap`, which seals it.
        { provide: PermissionRegistry, useFactory: () => new PermissionRegistry() },
        { provide: PERMISSION_KEY_LOOKUP, useExisting: PermissionRegistry },
        StepUpActionRegistry,
        // identity's answer to "may this seller session do this action now?" (seller OTP policy).
        {
          provide: STEP_UP_CHECK,
          inject: [STEP_UP_SOURCE],
          useFactory: (source: StepUpCheck): StepUpCheck => source,
        },
        // identity's single-use spend of an admin proof, in the caller's unit (issue #491).
        {
          provide: STEP_UP_CONSUMER,
          inject: [STEP_UP_CONSUMER_SOURCE],
          useFactory: (source: StepUpProofConsumer): StepUpProofConsumer => source,
        },
        StepUpGuard,
        // identity's live-admin answer for an anonymous request that rides on an admin's start
        // (a staff preview of a Draft language, ADR-0057 decision 10).
        {
          provide: LIVE_ADMIN_CHECK,
          inject: [JOB_CALL_CONTEXTS, AUTHORISATION_CHECK],
          useFactory: (
            contexts: JobCallContexts,
            authorisation: AuthorisationCheck,
          ): LiveAdminCheck => new IdentityLiveAdminCheck(contexts, authorisation),
        },
        {
          provide: USE_CASE_GATE,
          inject: [MarketRegistry, AUTHORISATION_CHECK],
          useFactory: (markets: MarketRegistry, authorisation: AuthorisationCheck) =>
            createUseCaseGate(markets, authorisation),
        },
      ],
      exports: [
        USE_CASE_GATE,
        PermissionRegistry,
        PERMISSION_KEY_LOOKUP,
        StepUpActionRegistry,
        STEP_UP_CHECK,
        STEP_UP_CONSUMER,
        StepUpGuard,
        LIVE_ADMIN_CHECK,
      ],
    };
  }
}
