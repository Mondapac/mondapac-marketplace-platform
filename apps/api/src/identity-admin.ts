import 'reflect-metadata';
import { IDENTITY_OPERATOR_COMMANDS, IDENTITY_OPERATOR_USAGE } from './modules/identity';
import { runOperatorEntry } from './operator-entry';

/**
 * The operator commands of identity design 7.4 in the api image:
 * `APP_ROLE=api node dist/identity-admin.js first-admin --market AU --email <address>` and
 * `... reset-admin-second-factor --market AU --email <address>`; on a server with `APP_ROLE=operator`
 * and `--operator <name>`.
 */
runOperatorEntry('identity-admin', IDENTITY_OPERATOR_COMMANDS, IDENTITY_OPERATOR_USAGE);
