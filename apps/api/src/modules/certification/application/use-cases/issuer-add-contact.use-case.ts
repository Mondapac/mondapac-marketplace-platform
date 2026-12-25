import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_ISSUER_EDIT } from '../../contracts/permissions';
import { IssuerContactAddedAudit } from '../../domain/audit';
import {
  isIssuerContactKind,
  issuerContactValueIn,
  MAX_ISSUER_CONTACTS,
} from '../../domain/issuer-contact';
import {
  adminOf,
  invalid,
  parseRegistryIssuerId,
  registryFailure,
  versionIn,
  type RegistryDependencies,
  type ValidationFailure,
} from '../registry/registry.shared';

export interface IssuerAddContactInput {
  readonly issuerId: unknown;
  readonly version: unknown;
  readonly kind: unknown;
  readonly value: unknown;
}

export interface IssuerContactOutput {
  readonly issuerId: string;
  readonly contactId: string;
  readonly version: number;
}

export type IssuerAddContactFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'issuer.not-found' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'issuer.derecognised' }
  | { readonly code: 'issuer.contact-exists' }
  | { readonly code: 'issuer.contact-limit' }
  | ValidationFailure;

/**
 * `issuers.add-contact` (certification design 3.2 rule 7; CA5): registers an email domain, phone or
 * web page of an issuer, the only contacts a reviewer may confirm a certificate through. Any state
 * but `derecognised`, which is terminal. The issuer's version moves with it, so two admins cannot
 * add the same contact or pass the limit together. One unit: the row, the version and
 * `certification.issuer.contact-added` (kind and id; the value is on the row, which is never
 * rewritten). Rule: key `certification.issuer.edit` (protected), not acting-as.
 */
export class IssuerAddContact extends UseCase<
  IssuerAddContactInput,
  IssuerContactOutput,
  IssuerAddContactFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.issuer-add-contact',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_ISSUER_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegistryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: IssuerAddContactInput,
  ): Promise<Result<IssuerContactOutput, IssuerAddContactFailure>> {
    if (adminOf(context, { write: true }) === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const issuerId = parseRegistryIssuerId(input.issuerId);
    if (issuerId === null) return invalid('issuerId', 'format');
    const version = versionIn(input.version);
    if (!version.ok) return err(version.error);
    const { kind } = input;
    if (!isIssuerContactKind(kind)) return invalid('kind', 'unknown');
    const value = issuerContactValueIn(kind, input.value);
    if (!value.ok) return invalid('value', value.code);
    const { deps } = this;
    const { market } = context;
    const now = deps.clock.now();
    const contactId = deps.ids.next<'IssuerContactChannel'>();
    return deps.unitOfWork
      .run<IssuerContactOutput, IssuerAddContactFailure>(market, async () => {
        const issuer = await deps.registry.issuer(market, issuerId);
        if (issuer === null) return err({ code: 'issuer.not-found' } as const);
        if (issuer.state === 'derecognised') return err({ code: 'issuer.derecognised' } as const);
        if (issuer.version !== version.value) return err({ code: 'conflict.stale' } as const);
        const contacts = await deps.registry.issuerContacts(market, issuerId);
        if (contacts.some((c) => c.kind === kind && c.value === value.value)) {
          return err({ code: 'issuer.contact-exists' } as const);
        }
        if (contacts.length >= MAX_ISSUER_CONTACTS) {
          return err({ code: 'issuer.contact-limit' } as const);
        }
        await deps.registry.bumpIssuerVersion(market, issuerId, version.value);
        await deps.registry.addIssuerContact(market, {
          id: contactId,
          issuerId,
          kind,
          value: value.value,
          createdAt: now,
        });
        await deps.audit.record(
          context,
          IssuerContactAddedAudit.entry(issuerId, { after: { contactId, kind } }),
        );
        return ok({ issuerId, contactId, version: version.value + 1 });
      })
      .catch((error: unknown) =>
        registryFailure(context, 'certification.issuer-add-contact', error),
      );
  }
}
