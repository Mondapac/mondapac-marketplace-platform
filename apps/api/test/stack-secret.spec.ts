import { cartStackSecret } from '../src/modules/cart/infrastructure/hmac-rate-counter-keys';
import { catalogStackSecret } from '../src/modules/catalog/infrastructure/hmac-rate-counter-keys';
import { certificationStackSecret } from '../src/modules/certification/infrastructure/hmac-rate-counter-keys';
import { identityThrottleSecret } from '../src/modules/identity/infrastructure/sessions/hmac-throttle-keys';
import { inventoryStackSecret } from '../src/modules/inventory/infrastructure/hmac-rate-counter-keys';
import { notificationsStackSecret } from '../src/modules/notifications/infrastructure/hmac-unsubscribe-tokens';
import { sellersStackSecret } from '../src/modules/sellers/infrastructure/hmac-rate-counter-keys';
import { rateLimitStackSecret } from '../src/platform/rate-limit/origin-keys';
import { deployedStackSecret } from '../src/platform/config/stack-secret';

const STACK_SECRET = '0123456789abcdef'.repeat(4);
const OTHER = 'fedcba9876543210'.repeat(4);

const owners = {
  cartStackSecret,
  catalogStackSecret,
  certificationStackSecret,
  identityThrottleSecret,
  inventoryStackSecret,
  notificationsStackSecret,
  rateLimitStackSecret,
  sellersStackSecret,
};

describe('the secrets a server derives from STACK_SECRET (ADR-0084)', () => {
  const server = {
    nodeEnv: 'production',
    nodeEnvExplicit: true,
    stackSecret: STACK_SECRET,
  } as const;
  const hex = (secret: Uint8Array) => Buffer.from(secret).toString('hex');

  it('gives every owner its own 32 bytes, the same at every start', () => {
    const secrets = Object.values(owners).map((secretOf) => hex(secretOf(server)));
    expect(new Set([...secrets, STACK_SECRET]).size).toBe(secrets.length + 1);
    for (const secret of secrets) expect(secret).toHaveLength(64);
    expect(Object.values(owners).map((secretOf) => hex(secretOf(server)))).toEqual(secrets);
  });

  it.each(Object.entries(owners))(
    '%s: another server has another, and none starts without',
    (_, secretOf) => {
      expect(secretOf({ ...server, stackSecret: OTHER })).not.toEqual(secretOf(server));
      expect(() => secretOf({ ...server, stackSecret: null })).toThrow(
        /A server needs STACK_SECRET/,
      );
      expect(() => secretOf({ nodeEnv: 'development', nodeEnvExplicit: false })).toThrow(
        /A server needs STACK_SECRET/,
      );
      // The stand-in of a developer's computer is never what a server derives.
      expect(secretOf({ nodeEnv: 'development', nodeEnvExplicit: true })).not.toEqual(
        secretOf(server),
      );
    },
  );

  // A changed derivation would silently make unsubscribe links and lookup indexes unusable.
  it('keeps the derivation', () => {
    expect(hex(deployedStackSecret(server, 'sellers')!)).toBe(
      '42f25c85d194ac9882d7b7a7a48338950a98a392be90a70927af1b1d1f4dc7d1',
    );
    expect(() => deployedStackSecret({ stackSecret: 'short' }, 'sellers')).toThrow(TypeError);
  });
});
