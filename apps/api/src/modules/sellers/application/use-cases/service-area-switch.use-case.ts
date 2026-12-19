import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpProofConsumer,
  type StepUpRefusal,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  SERVICE_AREA_SWITCHES,
  type ServiceAreaStore,
  type ServiceAreaSwitch,
} from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import { SELLERS_SERVICE_AREA_SWITCH_STEP_UP } from '../../contracts/step-up';
import { ServiceAreaSwitched } from '../../domain/audit';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';
import { areaTargetId } from '../service-areas/area-target-id';

/** The area from the path and the body as it came: `{ switch, on, expectedVersion }`. */
export interface ServiceAreaSwitchInput {
  readonly code?: unknown;
  readonly body?: unknown;
}

export interface ServiceAreaSwitchResult {
  readonly code: string;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  /** The area's version after the change (the one to send next time). */
  readonly version: number;
  /** False when the switch already held the value: nothing written, no audit row, no code spent. */
  readonly changed: boolean;
}

export type ServiceAreaSwitchFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'service-area.not-found' }
  | { readonly code: 'conflict.stale' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface ServiceAreaSwitchDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly serviceAreaStore: ServiceAreaStore;
  readonly serviceAreaLock: ServiceAreaSetLock;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const BODY_KEYS = ['switch', 'on', 'expectedVersion'] as const;
const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** True for an acting-as (Login as Seller) session: the reserved marker (identity design 3.4). */
function isActingAs(actor: CallContext['actor']): boolean {
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

function stepUpFailure(refusal: StepUpRefusal): ServiceAreaSwitchFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

interface ParsedSwitch {
  readonly switch: ServiceAreaSwitch;
  readonly on: boolean;
  readonly expectedVersion: number;
}

function parse(body: unknown): Result<ParsedSwitch, ServiceAreaSwitchFailure> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: { path: string; code: string }[] = [];
  for (const key of Object.keys(body).sort()) {
    if (!(BODY_KEYS as readonly string[]).includes(key)) {
      fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
    }
  }
  const { switch: which, on, expectedVersion } = body as Record<string, unknown>;
  if (typeof which !== 'string' || !(SERVICE_AREA_SWITCHES as readonly string[]).includes(which)) {
    fields.push({ path: 'switch', code: which === undefined ? 'required' : 'value' });
  }
  if (typeof on !== 'boolean') {
    fields.push({ path: 'on', code: on === undefined ? 'required' : 'type' });
  }
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 1
  ) {
    fields.push({
      path: 'expectedVersion',
      code: expectedVersion === undefined ? 'required' : 'type',
    });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({
    switch: which as ServiceAreaSwitch,
    on: on as boolean,
    expectedVersion: expectedVersion as number,
  });
}

/**
 * `sellers.service-area-switch` (ADR-0060 decisions 3 to 5, phase 2): an admin switches seller
 * sign-up or delivery of one area on or off. Rule `permissions [sellers.service-area.manage]`
 * (protected); admin population only, never in an acting-as session. The body is closed:
 * `switch` (`sellerOnboarding` | `delivery`), `on` and `expectedVersion` (the area's version the
 * admin saw). In one read-write unit, under the Market's exclusive area-set lock: an unknown or
 * archived area is `service-area.not-found`, another version is `conflict.stale`, a value already
 * held is `changed: false` with nothing written. Otherwise the admin's fresh two-step proof
 * (`sellers.service-area.switch`) is spent (a refusal commits nothing), the switch is set by a
 * conditional UPDATE on the version with a `switched` history row, and one audit row is written.
 * Every reader sees the change at its next question (no per-process copy); placed orders keep
 * their area, so closing delivery affects new checkouts only.
 */
export class ServiceAreaSwitchUseCase extends UseCase<
  ServiceAreaSwitchInput,
  ServiceAreaSwitchResult,
  ServiceAreaSwitchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-switch',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  readonly #logger = new Logger('ServiceAreaSwitch');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaSwitchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ServiceAreaSwitchInput,
  ): Promise<Result<ServiceAreaSwitchResult, ServiceAreaSwitchFailure>> {
    const result = await this.change(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.service-area-switch',
      code: result.ok ? (result.value.changed ? 'changed' : 'unchanged') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async change(
    context: CallContext,
    input: ServiceAreaSwitchInput,
  ): Promise<Result<ServiceAreaSwitchResult, ServiceAreaSwitchFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAs(actor)) {
      return err({ code: 'access.denied' });
    }
    if (typeof input.code !== 'string' || !CODE.test(input.code)) {
      return err({ code: 'service-area.not-found' });
    }
    const code = input.code;
    const parsed = parse(input.body);
    if (!parsed.ok) return parsed;
    const wanted = parsed.value;
    const { unitOfWork, serviceAreaStore, serviceAreaLock, audit, stepUp, ids, clock } = this.deps;

    return unitOfWork.run<ServiceAreaSwitchResult, ServiceAreaSwitchFailure>(market, async () => {
      await serviceAreaLock.lock(market, 'exclusive');
      const area = (await serviceAreaStore.listAreas(market)).find((entry) => entry.code === code);
      if (area === undefined || area.archived) return err({ code: 'service-area.not-found' });
      if (area.version !== wanted.expectedVersion) return err({ code: 'conflict.stale' });
      const before =
        wanted.switch === 'delivery' ? area.deliveryEnabled : area.sellerOnboardingEnabled;
      if (before === wanted.on) {
        return ok({
          code,
          sellerOnboardingEnabled: area.sellerOnboardingEnabled,
          deliveryEnabled: area.deliveryEnabled,
          version: area.version,
          changed: false,
        });
      }
      // The proof is spent only for a change that is saved; a refusal commits nothing.
      const spent = await stepUp.consume(context, SELLERS_SERVICE_AREA_SWITCH_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      const version = await serviceAreaStore.setSwitch(
        market,
        {
          code,
          switch: wanted.switch,
          on: wanted.on,
          expectedVersion: wanted.expectedVersion,
          by: actor.accountId,
          note: null,
        },
        { ids, clock },
      );
      if (version === null) return err({ code: 'conflict.stale' });
      await audit.record(
        context,
        ServiceAreaSwitched.entry(areaTargetId(market, code), {
          before: { on: before },
          after: {
            switch: wanted.switch === 'delivery' ? 'delivery' : 'seller-onboarding',
            on: wanted.on,
            version,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok({
        code,
        sellerOnboardingEnabled:
          wanted.switch === 'sellerOnboarding' ? wanted.on : area.sellerOnboardingEnabled,
        deliveryEnabled: wanted.switch === 'delivery' ? wanted.on : area.deliveryEnabled,
        version,
        changed: true,
      });
    });
  }
}
