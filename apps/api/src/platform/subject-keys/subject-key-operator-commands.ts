import type { OperatorCommand } from '../operator/operator-command';
import { SubjectKeyAdoption } from './subject-key-adoption';

/**
 * The operator command of the subject keys, run once on a server on which a prepared database was
 * restored (docs/security/runbooks/subject-keys-kms.md, "A prepared database"). The body holds
 * counts and a code only.
 */
export const SUBJECT_KEY_OPERATOR_COMMANDS: readonly OperatorCommand[] = Object.freeze([
  {
    name: 'adopt-local-keys',
    flags: [],
    async run(app, context) {
      const result = await app.get(SubjectKeyAdoption).execute(context.market);
      return result.ok
        ? { done: true, body: { outcome: 'complete', ...result.value } }
        : { done: false, body: { outcome: result.error } };
    },
  },
]);

export const SUBJECT_KEY_OPERATOR_USAGE = '       operator adopt-local-keys --market <id>';
