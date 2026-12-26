import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { outdatedMailKeys } from '../mail-text-sync-flow';
import type { TranslationsDependencies } from '../translations-dependencies';

type OutdatedMailKeys = ReadonlyMap<string, readonly string[]> | null;

/** `languages.read-outdated-mail-keys`: which texts of the mails have a translation behind their English, and in which added languages, for the list of the emails in the admin panel. Rule `anonymous`: names of keys and codes of languages only; the asking use case has its own rule. */
export class ReadOutdatedMailKeys extends UseCase<Record<string, never>, OutdatedMailKeys, never> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-outdated-mail-keys',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OutdatedMailKeys, never>> {
    return ok(await outdatedMailKeys(this.deps, context));
  }
}
