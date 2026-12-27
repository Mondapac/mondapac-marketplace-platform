import { Logger } from '@nestjs/common';
import { SES_SERVER } from '../../../../test/support/sns-fakes';
import { testerWith } from '../../../../test/support/connection-tester';
import { testAppConfig, testMarketId } from '../../../../test/support/test-config';
import type { ConnectionFetch } from '../connection-check';
import { AMAZON_SES_CONNECTION } from './amazon-ses';

const KEY = {
  'access-key-id': 'AKIAIOSFODNN7EXAMPLE',
  'secret-access-key': 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};
const mailSes = {
  ...SES_SERVER,
  blockKeys: { keys: { 1: 'k'.repeat(43) }, currentVersion: 1 },
};
const config = { ...testAppConfig(), mailSes };
const identity = (account: string, arn: string) =>
  new Response(
    `<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>${arn}</Arn><UserId>AIDAEXAMPLE</UserId>` +
      `<Account>${account}</Account></GetCallerIdentityResult></GetCallerIdentityResponse>`,
  );
const refusal = (code: string, message = 'no', status = 403) =>
  new Response(
    `<ErrorResponse><Error><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>`,
    {
      status,
    },
  );

describe('the key of Amazon SES', () => {
  beforeEach(() => void jest.spyOn(Logger.prototype, 'log').mockImplementation());
  afterEach(() => jest.restoreAllMocks());
  const outcomeOf = async (answer: () => Response, used = config) => {
    const calls: Parameters<ConnectionFetch>[] = [];
    const tester = testerWith((...call) => {
      calls.push(call);
      return Promise.resolve(answer());
    }, used.mailSes);
    return { outcome: await tester.test(AMAZON_SES_CONNECTION, testMarketId('AU'), KEY), calls };
  };

  it('asks AWS whose key it is, and sends no mail', async () => {
    const { outcome, calls } = await outcomeOf(() =>
      identity('111122223333', 'arn:aws:iam::111122223333:user/mondapac-mail'),
    );
    expect(outcome).toBe('working');
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe('https://sts.ap-southeast-2.amazonaws.com/');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(init.body).toBe('Action=GetCallerIdentity&Version=2011-06-15');
    expect(JSON.stringify(init)).not.toContain('wJalr');
  });

  it.each<[string, () => Response]>([
    ['of another account', () => identity('999999999999', 'arn:aws:iam::999999999999:user/a')],
    ['of the root user', () => identity('111122223333', 'arn:aws:iam::111122223333:root')],
    ['of a role', () => identity('111122223333', 'arn:aws:sts::111122223333:assumed-role/a/b')],
    ['AWS does not know', () => refusal('InvalidClientTokenId')],
    ['with a wrong secret', () => refusal('SignatureDoesNotMatch')],
  ])('refuses a key %s', async (_case, answer) => {
    expect((await outcomeOf(answer)).outcome).toBe('refused');
  });

  it.each<[string, () => Response]>([
    ['its service is busy', () => refusal('Throttling', 'slow', 400)],
    ['our clock is wrong', () => refusal('SignatureDoesNotMatch', 'Signature expired: x')],
    ['the answer is something else', () => new Response('<html>')],
  ])('knows nothing about the key when %s', async (_case, answer) => {
    expect((await outcomeOf(answer)).outcome).toBe('no-answer');
  });

  it('asks nobody on a server that is not set up', async () => {
    const { outcome, calls } = await outcomeOf(() => identity('', ''), {
      ...config,
      mailSes: null as never,
    });
    expect(outcome).toBe('no-answer');
    expect(calls).toEqual([]);
    expect(AMAZON_SES_CONNECTION.isServerReady!(testAppConfig())).toBe(false);
  });

  it('takes only a long-lived access key', () => {
    const [accessKey, secret] = AMAZON_SES_CONNECTION.fields;
    expect(accessKey!.pattern.test(KEY['access-key-id'])).toBe(true);
    expect(accessKey!.pattern.test('ASIAIOSFODNN7EXAMPLE')).toBe(false);
    expect(secret!.pattern.test(KEY['secret-access-key'])).toBe(true);
  });
});
