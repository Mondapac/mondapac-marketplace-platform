import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_ISSUER_EDIT } from '../../contracts/permissions';
import { IssuerContactRetiredAudit } from '../../domain/audit';
import {
  adminOf,
  invalid,
  parseRegistryIssuerId,
  registryFailure,
  versionIn,
  type RegistryDependencies,
  type ValidationFailure,
} from '../registry/registry.shared';
import type { IssuerContactOutput } from './issuer-add-contact.use-case';

export interface IssuerRetireContactInput {
  readonly issuerId: unknown;
  readonly contactId: unknown;
  readonly version: unknown;
}

export type IssuerRetireContactFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'issuer.not-found' }
  | { readonly code: 'issuer.contact-not-found' }
  | { readonly code: 'conflict.stale' }
  | ValidationFailure;

/**
 * `issuers.retire-contact` (certification design 3.2 rule 7; data design 3.7): takes a contact out
 * of use, in any state of the issuer. The row stays, because recorded confirmations name it, and is
 * never revived: the same contact added again is a new row. One unit: `retired_at`, the issuer's
 * version and `certification.issuer.contact-retired`. Rule: key `certification.issuer.edit`
 * (protected), not acting-as.
 */
export class IssuerRetireContact extends UseCase<
  IssuerRetireContactInput,
  IssuerContactOutput,
  IssuerRetireContactFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.issuer-retire-contact',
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
    input: IssuerRetireContactInput,
  ): Promise<Result<IssuerContactOutput, IssuerRetireContactFailure>> {
    if (adminOf(context, { write: true }) === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const issuerId = parseRegistryIssuerId(input.issuerId);
    if (issuerId === null) return invalid('issuerId', 'format');
    if (typeof input.contactId !== 'string') return invalid('contactId', 'format');
    const parsed = parseId<'IssuerContactChannel'>(input.contactId);
    if (!parsed.ok) return invalid('contactId', 'format');
    const contactId = parsed.value;
    const version = versionIn(input.version);
    if (!version.ok) return err(version.error);
    const { deps } = this;
    const { market } = context;
    const now = deps.clock.now();
    return deps.unitOfWork
      .run<IssuerContactOutput, IssuerRetireContactFailure>(market, async () => {
        const issuer = await deps.registry.issuer(market, issuerId);
        if (issuer === null) return err({ code: 'issuer.not-found' } as const);
        if (issuer.version !== version.value) return err({ code: 'conflict.stale' } as const);
        const contacts = await deps.registry.issuerContacts(market, issuerId);
        const contact = contacts.find((c) => c.id === contactId);
        if (contact === undefined) return err({ code: 'issuer.contact-not-found' } as const);
        await deps.registry.bumpIssuerVersion(market, issuerId, version.value);
        await deps.registry.retireIssuerContact(market, { issuerId, contactId, retiredAt: now });
        await deps.audit.record(
          context,
          IssuerContactRetiredAudit.entry(issuerId, {
            after: { contactId, kind: contact.kind },
          }),
        );
        return ok({ issuerId, contactId, version: version.value + 1 });
      })
      .catch((error: unknown) =>
        registryFailure(context, 'certification.issuer-retire-contact', error),
      );
  }
}
