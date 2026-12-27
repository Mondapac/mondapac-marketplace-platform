import type { MarketId } from '@mondapac/shared-kernel';
import type { AwsAccessKey } from '../../aws/signed-request';
import type { Connections } from '../../connections/connections';

/** The code of the declared connection (`connections/services/amazon-ses.ts`). */
const SES_CONNECTION = 'amazon-ses';

/** The access key an admin saved, right now; null when there is none or this server cannot open it. */
export function sesKeyOf(connections: Connections, marketId: MarketId): AwsAccessKey | null {
  const state = connections.stateOf(marketId, SES_CONNECTION);
  return state.source === 'none'
    ? null
    : {
        accessKeyId: state.values.get('access-key-id'),
        secretAccessKey: state.values.get('secret-access-key'),
      };
}
