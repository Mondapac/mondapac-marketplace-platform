import { RARE_SELLER_FIELDS } from '../../src/platform/audit/audit-log-reader';
import { AUDIT_VALUE_KEYS } from '../../src/modules/security/domain/audit-log-fields';
import { realPermissionRegistry } from '../support/permission-registry';
import snapshot from './audit-action-catalogue.snapshot.json';

// What the admin Activity page asks of the real modules (platform-audit.md 10, D3): the keys that
// open amounts, and the fields that name a seller. That every guarded action has a key is in
// audit-action-catalogue.contract.spec.ts, on the booted catalogue.

describe('the values of the audit log over the real modules', () => {
  it('opens an amount with a platform key of the same module', () => {
    const registry = realPermissionRegistry();
    for (const [prefix, ...keys] of AUDIT_VALUE_KEYS) {
      expect(keys).not.toEqual([]);
      for (const key of keys) {
        expect([key, registry.get(key)?.scope]).toEqual([key, 'platform']);
        expect(key.split('.')[0]).toBe(prefix.split('.')[0]);
      }
    }
  });

  it('knows every field that names a seller', () => {
    const names = new Set(
      snapshot.flatMap(({ before, after }) =>
        [...Object.keys(before ?? {}), ...Object.keys(after ?? {})].filter((name) =>
          /sellerids?$/i.test(name),
        ),
      ),
    );
    expect([...names].sort()).toEqual([...RARE_SELLER_FIELDS, 'sellerId'].sort());
  });
});
