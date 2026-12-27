import { SystemClock } from '../../clock/system-clock';
import { signedAwsHeaders } from '../../aws/signed-request';
import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';

/** AWS says these when it knows the key and does not accept it, or knows no such key. */
const REFUSALS: readonly string[] = [
  'InvalidClientTokenId',
  'SignatureDoesNotMatch',
  'AccessDenied',
];
/** Our clock is wrong: says nothing about the key, though AWS answers it as a bad signature. */
const CLOCK = /<Message>Signature (?:expired|not yet current)/;

const textOf = (xml: string, name: string): string | null =>
  new RegExp(`<${name}>([^<]{1,2048})</${name}>`).exec(xml)?.[1] ?? null;

/**
 * Asks AWS whose key this is (STS `GetCallerIdentity`): it needs no permission and sends nothing. Only
 * the key of a user in the account that this server is set up for counts; the key of the account's
 * root user never does. What the key may do is proved by the test email.
 */
const probe: ConnectionProbe = async (values, ask, _marketId, { mailSes }) => {
  if (mailSes === null) return 'no-answer';
  const { region, accountId } = mailSes;
  const host = `sts.${region}.amazonaws.com`;
  const body = 'Action=GetCallerIdentity&Version=2011-06-15';
  const contentType = 'application/x-www-form-urlencoded; charset=utf-8';
  const headers = await signedAwsHeaders(
    { host, path: '/', region, service: 'sts', contentType, body },
    { accessKeyId: values['access-key-id']!, secretAccessKey: values['secret-access-key']! },
    new Date(new SystemClock().now().epochMilliseconds),
  );
  const answer = await ask({ url: `https://${host}/`, method: 'POST', headers, body });
  if (answer === null) return 'no-answer';
  if (answer.status !== 200) {
    const code = textOf(answer.text, 'Code');
    return code !== null && REFUSALS.includes(code) && !CLOCK.test(answer.text)
      ? 'refused'
      : 'no-answer';
  }
  const account = textOf(answer.text, 'Account');
  const arn = textOf(answer.text, 'Arn');
  if (account === null || arn === null) return 'no-answer';
  return account === accountId && arn.startsWith(`arn:aws:iam::${accountId}:user/`)
    ? 'working'
    : 'refused';
};

/**
 * Amazon SES, which sends the emails of the whole site: the access key of one IAM user that may do
 * nothing but send (docs/security/runbooks/amazon-ses.md). The server's environment never holds it. A
 * saved key sends nothing until an admin switches "Send email through Amazon SES" on.
 */
export const AMAZON_SES_CONNECTION: ConnectionService = {
  code: 'amazon-ses',
  scope: 'site',
  fields: [
    // A long-lived key of a user (AKIA); a temporary one (ASIA) would stop within hours.
    { code: 'access-key-id', kind: 'identifier', pattern: /^AKIA[A-Z0-9]{16}$/ },
    { code: 'secret-access-key', kind: 'password', pattern: /^[A-Za-z0-9/+]{40}$/ },
  ],
  highRisk: () => true,
  serverValues: () => null,
  isServerReady: ({ mailSes }) => mailSes !== null,
  mustWork: true,
  probe,
};
