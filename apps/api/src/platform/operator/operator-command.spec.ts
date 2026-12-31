import type { INestApplicationContext } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../test/support/test-config';
import { ID_GENERATOR } from '../ids/ids.module';
import { MarketContextFactory } from '../market-context/market-context.factory';
import { PLATFORM_TENANT_ID } from '../market-context/tenant';
import {
  OPERATOR_COMMAND_EXIT,
  parseOperatorArguments,
  runOperatorCommand,
  type OperatorCommand,
  type OperatorLogEntry,
} from './operator-command';

// The platform runner of operator commands (platform-audit 9.2; identity design 7.4; slice 7b):
// its arguments, the Market's SYSTEM context it builds, the operator line written before the
// command acts (a failed line refuses), and an output of codes and ids only.

const EMAIL = 'Root.Admin@Example.com';
const USAGE = 'usage: test-command <act> --market <id> --email <address>';
const HOST = { osUser: 'ops', host: 'bastion-1', nameRequired: false };

function commandRecording(done = true) {
  const runs: { context: CallContext; values: Readonly<Record<string, string>> }[] = [];
  const command: OperatorCommand = {
    name: 'act',
    flags: ['email'],
    run: (_app, context, values) => {
      runs.push({ context, values });
      return Promise.resolve({
        done,
        body: done ? { outcome: 'acted', id: 'id-1' } : { outcome: 'act.refused' },
      });
    },
  };
  return { command, runs };
}

describe('parseOperatorArguments', () => {
  const { command } = commandRecording();

  it.each([
    [['act', '--market', 'AU', '--email', EMAIL]],
    [['act', '--email', EMAIL, '--market', 'AU']],
  ])('reads %j', (argv) => {
    expect(parseOperatorArguments([command], argv)).toEqual(
      ok({ command, marketId: 'AU', operator: null, values: { email: EMAIL } }),
    );
  });

  it.each([
    [[]],
    [['other', '--market', 'AU', '--email', EMAIL]],
    [['act', '--market', 'AU']],
    [['act', '--email', EMAIL]],
    [['act', '--market', 'AU', '--email']],
    [['act', '--market', 'AU', '--email', '']],
    [['act', '--market', 'AU', '--market', 'ZZ', '--email', EMAIL]],
    [['act', '--market', 'AU', '--email', EMAIL, '--extra', 'x']],
    [['act', 'market', 'AU', '--email', EMAIL]],
    [['act', '--market=AU', '--email', EMAIL]],
    [['act', '--market', 'AU', '--email', EMAIL, '--operator', EMAIL]],
    [['act', '--market', 'AU', '--email', EMAIL, '--operator', 'Dana']],
    [['act', '--market', 'AU', '--email', EMAIL, '--operator', 'dana', '--operator', 'sam']],
  ])('refuses %j', (argv) => {
    expect(parseOperatorArguments([command], argv)).toEqual(err('usage'));
  });
});

describe('parseOperatorArguments with optional flags', () => {
  const command = { ...commandRecording().command, optionalFlags: ['head'] };
  const given = ['act', '--market', 'AU', '--email', EMAIL];

  it('reads the operator and an optional flag, and does without them', () => {
    expect(
      parseOperatorArguments([command], [...given, '--operator', 'dana.k', '--head', '1:2:3']),
    ).toEqual(
      ok({
        command,
        marketId: 'AU',
        operator: 'dana.k',
        values: { email: EMAIL, head: '1:2:3' },
      }),
    );
    expect(parseOperatorArguments([command], given)).toMatchObject({ ok: true });
    expect(parseOperatorArguments([command], ['act', '--market', 'AU', '--head', 'x'])).toEqual(
      err('usage'),
    );
  });
});

describe.each(TEST_MARKETS)('runOperatorCommand for market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);

  function appFor() {
    const factory = {
      forMarket: (requested: string) =>
        requested === code ? ok(market) : err({ code: 'market.not-hosted' }),
    };
    const ids = new SequenceIdGenerator(
      new FixedClock(Temporal.Instant.from('2026-10-08T06:00:00Z')),
    );
    return {
      get: (token: unknown) =>
        token === MarketContextFactory ? factory : token === ID_GENERATOR ? ids : undefined,
    } as unknown as INestApplicationContext;
  }

  it('writes the operator line first, then runs the command as the Market system actor', async () => {
    const { command, runs } = commandRecording();
    const order: string[] = [];
    const logged: OperatorLogEntry[] = [];
    const output: string[] = [];

    const exit = await runOperatorCommand(
      appFor(),
      [command],
      ['act', '--market', code, '--email', EMAIL],
      HOST,
      (line) => {
        order.push('log');
        logged.push(line);
        return Promise.resolve();
      },
      (line) => {
        order.push('output');
        output.push(line);
      },
      USAGE,
    );

    expect(exit).toBe(OPERATOR_COMMAND_EXIT.done);
    expect(order).toEqual(['log', 'output']);
    expect(runs).toHaveLength(1);
    const context = runs[0]!.context;
    expect(context.actor.kind).toBe('system');
    expect(context.market.marketId).toBe(code);
    expect(runs[0]!.values).toEqual({ email: EMAIL });

    expect(logged[0]).toEqual({
      operator: null,
      osUser: 'ops',
      host: 'bastion-1',
      command: 'act',
      marketId: code,
      correlationId: context.correlationId,
    });
    expect(JSON.parse(output[0]!)).toEqual({
      command: 'act',
      marketId: code,
      correlationId: context.correlationId,
      outcome: 'acted',
      id: 'id-1',
    });
    // The address is personal data: never in the operator line or the output.
    const written = [JSON.stringify(logged), ...output].join('\n').toLowerCase();
    expect(written).not.toContain(EMAIL.toLowerCase());
  });

  it('asks who the operator is where every operator is the same system user', async () => {
    const { command, runs } = commandRecording();
    const logged: OperatorLogEntry[] = [];
    const output: string[] = [];
    const run = (...more: string[]) =>
      runOperatorCommand(
        appFor(),
        [command],
        ['act', '--market', code, '--email', EMAIL, ...more],
        { osUser: 'node', host: 'a1b2c3', nameRequired: true },
        (entry) => (logged.push(entry), Promise.resolve()),
        (line) => output.push(line),
        USAGE,
      );

    await expect(run()).resolves.toBe(OPERATOR_COMMAND_EXIT.refused);
    expect(output).toEqual(['act: add --operator <your name>, small letters such as dana.k']);
    expect([logged, runs]).toEqual([[], []]);
    await expect(run('--operator', 'dana.k')).resolves.toBe(OPERATOR_COMMAND_EXIT.done);
    expect(logged).toMatchObject([{ osUser: 'node', operator: 'dana.k' }]);
    expect(runs[0]!.values).toEqual({ email: EMAIL });
  });

  it('refuses, and runs nothing, when the operator line cannot be written', async () => {
    const { command, runs } = commandRecording();
    const output: string[] = [];

    const exit = await runOperatorCommand(
      appFor(),
      [command],
      ['act', '--market', code, '--email', EMAIL],
      HOST,
      () => Promise.reject(new Error('sink down')),
      (line) => output.push(line),
      USAGE,
    );

    expect(exit).toBe(OPERATOR_COMMAND_EXIT.refused);
    expect(runs).toEqual([]);
    expect(output).toEqual(['act: the operator log could not be written; nothing was done']);
  });

  it('refuses a Market this stack does not host, before any line or run, without echoing it', async () => {
    const { command, runs } = commandRecording();
    const logged: OperatorLogEntry[] = [];
    const output: string[] = [];

    const exit = await runOperatorCommand(
      appFor(),
      [command],
      ['act', '--market', 'QQ', '--email', EMAIL],
      HOST,
      (line) => {
        logged.push(line);
        return Promise.resolve();
      },
      (line) => output.push(line),
      USAGE,
    );

    expect(exit).toBe(OPERATOR_COMMAND_EXIT.refused);
    expect(runs).toEqual([]);
    expect(logged).toEqual([]);
    expect(output).toEqual(['act: that Market is not hosted by this stack']);
  });

  it('prints the usage for malformed arguments and runs nothing', async () => {
    const { command, runs } = commandRecording();
    const output: string[] = [];

    const exit = await runOperatorCommand(
      appFor(),
      [command],
      ['act', '--market', code],
      HOST,
      () => Promise.resolve(),
      (line) => output.push(line),
      USAGE,
    );

    expect(exit).toBe(OPERATOR_COMMAND_EXIT.refused);
    expect(runs).toEqual([]);
    expect(output).toEqual([USAGE]);
  });

  it('exits 2 with the use case code when the command declines', async () => {
    const { command } = commandRecording(false);
    const output: string[] = [];

    const exit = await runOperatorCommand(
      appFor(),
      [command],
      ['act', '--market', code, '--email', EMAIL],
      HOST,
      () => Promise.resolve(),
      (line) => output.push(line),
      USAGE,
    );

    expect(exit).toBe(OPERATOR_COMMAND_EXIT.declined);
    expect(JSON.parse(output[0]!)).toMatchObject({ outcome: 'act.refused', marketId: code });
  });
});
