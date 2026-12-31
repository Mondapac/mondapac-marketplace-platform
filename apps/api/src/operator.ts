import 'reflect-metadata';
import { CATALOG_OPERATOR_COMMANDS, CATALOG_OPERATOR_USAGE } from './modules/catalog';
import { IDENTITY_OPERATOR_COMMANDS, IDENTITY_OPERATOR_USAGE } from './modules/identity';
import { runOperatorEntry } from './operator-entry';
import {
  AUDIT_EPOCH_OPERATOR_COMMANDS,
  AUDIT_EPOCH_OPERATOR_USAGE,
} from './platform/audit/audit-epoch-operator-commands';
import {
  SUBJECT_KEY_OPERATOR_COMMANDS,
  SUBJECT_KEY_OPERATOR_USAGE,
} from './platform/subject-keys/subject-key-operator-commands';

/**
 * Every operator command of the api image: identity's (design 7.4), catalog's, the subject keys'
 * (ADR-0083) and the audit chain's (platform-audit.md 9.1). `identity-admin.js` runs identity's alone
 * and stays for the runbooks that name it. For example:
 * `APP_ROLE=api node dist/operator.js reprocess-image-formats --market AU` (catalog, SEO 6B-2),
 * `... reprocess-photo-studio --market AU --batch 5000` (catalog, photo studio 3b),
 * `... adopt-local-keys --market AU` and, on a server with `APP_ROLE=operator`,
 * `... audit-chain-new-epoch --market AU --reason restore --operator dana`.
 */
runOperatorEntry(
  'operator',
  [
    ...IDENTITY_OPERATOR_COMMANDS,
    ...CATALOG_OPERATOR_COMMANDS,
    ...SUBJECT_KEY_OPERATOR_COMMANDS,
    ...AUDIT_EPOCH_OPERATOR_COMMANDS,
  ],
  [
    IDENTITY_OPERATOR_USAGE,
    CATALOG_OPERATOR_USAGE,
    SUBJECT_KEY_OPERATOR_USAGE,
    AUDIT_EPOCH_OPERATOR_USAGE,
    'on a server also: --operator <your name>',
  ].join('\n'),
);
