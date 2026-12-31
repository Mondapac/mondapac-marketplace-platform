import { hostname, userInfo } from 'node:os';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { databaseAccepted } from './check-database-role';
import { loadEnvFile } from './load-env-file';
import { AuditAnchors } from './platform/audit/audit-anchors';
import { InvalidConfigError, loadAppConfig } from './platform/config/app-config';
import {
  OPERATOR_COMMAND_EXIT,
  runOperatorCommand,
  type OperatorCommand,
} from './platform/operator/operator-command';
import { DatabaseProbe } from './platform/persistence/database-probe';
import { operatorLoginOf } from './platform/worker/database-login';

/**
 * Runs one operator command (`operator.js`, `identity-admin.js`). Same configuration, module graph and
 * start-up checks as the api; no HTTP listener, no worker runtime. On a server it runs with
 * `APP_ROLE=operator`, its own database login and the settings of the bucket outside the server; on
 * a computer `APP_ROLE=api` will do. Before the command acts, the operator line of
 * `platform-audit.md` 9.2 goes to the operator log, and a line that cannot be written refuses the
 * command. The result goes to standard output as one JSON line of codes and ids. Exit 0 done, 2
 * declined by the command, 1 refused.
 */
export function runOperatorEntry(
  name: string,
  commands: readonly OperatorCommand[],
  usage: string,
): void {
  run(commands, usage).then(
    (code) => process.exit(code),
    (error: unknown) => {
      process.stderr.write(
        `${error instanceof InvalidConfigError ? error.message : `${name}: the command failed (${classOf(error)})`}\n`,
      );
      process.exit(OPERATOR_COMMAND_EXIT.refused);
    },
  );
}

async function run(commands: readonly OperatorCommand[], usage: string): Promise<number> {
  loadEnvFile();
  const config = loadAppConfig(process.env);
  const context = await NestFactory.createApplicationContext(AppModule.register({ config }), {
    bufferLogs: true,
  });
  try {
    const logger = context.get(Logger);
    context.useLogger(logger);
    if (!(await databaseAccepted(context.get(DatabaseProbe), logger, operatorLoginOf(config)))) {
      return OPERATOR_COMMAND_EXIT.refused;
    }
    return await runOperatorCommand(
      context,
      commands,
      process.argv.slice(2),
      {
        osUser: userInfo().username,
        host: hostname(),
        nameRequired: config.nodeEnv === 'production',
      },
      context.get(AuditAnchors).operatorLog,
      (line) => process.stdout.write(`${line}\n`),
      usage,
    );
  } finally {
    await context.close();
  }
}

/** An error's class name only: a driver message can quote values, so it is never printed. */
function classOf(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)
    ? error.name
    : 'Error';
}
