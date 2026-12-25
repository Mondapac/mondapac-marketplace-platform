import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The permission keys the API declares, with their scope, read as text from each module's
// contracts/permissions.ts: the panel never imports API code (ADR-0034 decision 8). Read are the
// `key:` and `scope:` of a definePermission call and identity's `platform(…)` / `seller(…)` helpers.

const MODULES = resolve(dirname(fileURLToPath(import.meta.url)), '../../api/src/modules');
const DEFINED = /\bkey:\s*'([a-z0-9.-]+)',\s*scope:\s*'(platform|seller)'/g;
const HELPER = /\b(platform|seller)\(\s*'([a-z0-9.-]+)'/g;

const KEY_LIKE = /'([a-z][a-z0-9-]*\.[a-z0-9-]+\.[a-z0-9-]+)'/g;

function permissionFiles(): string[] {
  return readdirSync(MODULES)
    .map((module) => join(MODULES, module, 'contracts', 'permissions.ts'))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'));
}

/** Every string shaped like a key in those files, so a key declared in a new form is noticed. */
export function keyLikeStrings(): string[] {
  return permissionFiles().flatMap((text) => [...text.matchAll(KEY_LIKE)].map(([, key]) => key!));
}

export function declaredPermissionScopes(): ReadonlyMap<string, 'platform' | 'seller'> {
  const scopes = new Map<string, 'platform' | 'seller'>();
  for (const text of permissionFiles()) {
    for (const [, key, scope] of text.matchAll(DEFINED)) {
      scopes.set(key!, scope as 'platform' | 'seller');
    }
    for (const [, scope, key] of text.matchAll(HELPER)) {
      scopes.set(key!, scope as 'platform' | 'seller');
    }
  }
  return scopes;
}

/** What a Seller Owner's session holds: every seller key the API declares, and no other. */
export function sellerOwnerKeys(): string[] {
  return [...declaredPermissionScopes()]
    .filter(([, scope]) => scope === 'seller')
    .map(([key]) => key)
    .sort();
}
