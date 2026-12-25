import type { HttpException } from '@nestjs/common';
import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import type { PlatformRoleCatalogue } from '../application/use-cases/list-platform-roles.use-case';
import { fail } from './customer-sign-up.controller';
import type { RoleCatalogueView } from './role-editor.dto';

// The HTTP adapters of the role editor shared by the admin and the seller controllers (identity
// design 5.2, 8.6; slice 10): the status of each refusal, the closed JSON body, the path id and
// the catalogue as JSON. The design names codes, not statuses.

/**
 * Chosen: a role that is not one of the actor's reach is 404, byte-identical to a missing one; a
 * rule of R1 or R11 the actor does not meet is 403; a state that refuses the change (seeded,
 * held, name taken, limit reached) is 409; a Market without the limit configured is 503.
 */
export const ROLE_EDITOR_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'role.unknown': 404,
  'role.not-grantable': 403,
  'role.read-only': 409,
  'role.in-use': 409,
  'role.name-taken': 409,
  'role.limit': 409,
  // "Update team access": the list grew since the owner read it.
  'team-access.changed': 409,
  'system-requests.already-pending': 409,
  // The platform editor's fresh admin two-step code (issue #491).
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'access.unavailable': 503,
});

export type RoleRefusal = {
  readonly code: string;
  readonly fields?: readonly unknown[];
  /** `system-requests.already-pending`: the number of the request that already waits (SR-n). */
  readonly pendingNumber?: number;
  /** `second-factor.required` and `.enrolment-required`: the admin action the code is for. */
  readonly actionKey?: string;
};

export function roleRefusal(error: RoleRefusal): HttpException {
  const status =
    ROLE_EDITOR_STATUS[error.code] ??
    ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS] ??
    500;
  if (error.pendingNumber !== undefined) {
    return fail(status, error.code, { pendingNumber: error.pendingNumber });
  }
  if (error.actionKey !== undefined)
    return fail(status, error.code, { actionKey: error.actionKey });
  return error.fields === undefined
    ? fail(status, error.code)
    : fail(status, error.code, { fields: error.fields });
}

/** A path id: malformed answers as an unknown role, byte-identical to a missing one (5.2). */
export function rolePathId(raw: string): Id<'Role'> | HttpException {
  const parsed = parseId<'Role'>(raw);
  return parsed.ok ? parsed.value : roleRefusal({ code: 'role.unknown' });
}

const BODY_FIELDS = ['name', 'permissionKeys'] as const;
const EDIT_FIELDS = ['name', 'permissionKeys', 'expectedVersion'] as const;
const MAX_ECHOED = 5;

const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/**
 * The body of create and edit: JSON only, a closed object with `name` (a string) and
 * `permissionKeys` (an array; the use case checks each element, so no key is echoed). An unknown
 * field name is echoed truncated and capped, as the other closed bodies do.
 */
export function roleBody(
  request: Request,
  body: unknown,
): { name: string; permissionKeys: unknown } | HttpException;
/** With `withVersion`, `expectedVersion` (a positive integer) is required (the edit body). */
export function roleBody(
  request: Request,
  body: unknown,
  withVersion: true,
): { name: string; permissionKeys: unknown; expectedVersion: number } | HttpException;
export function roleBody(
  request: Request,
  body: unknown,
  withVersion = false,
): { name: string; permissionKeys: unknown; expectedVersion?: number } | HttpException {
  const allowed: readonly string[] = withVersion ? EDIT_FIELDS : BODY_FIELDS;
  if (request.is('application/json') !== 'application/json') {
    return fail(415, 'request.body-unsupported');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return roleRefusal({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const record = body as Record<string, unknown>;
  const fields: { path: string; code: string }[] = Object.keys(record)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, MAX_ECHOED)
    .map((key) => ({ path: key.slice(0, 32), code: 'unknown-field' }));
  for (const field of allowed) {
    const value = Object.hasOwn(record, field) ? record[field] : undefined;
    if (value === undefined) fields.push({ path: field, code: 'required' });
    else if (field === 'name' && typeof value !== 'string')
      fields.push({ path: field, code: 'type' });
    else if (field === 'permissionKeys' && !Array.isArray(value)) {
      fields.push({ path: field, code: 'type' });
    } else if (field === 'expectedVersion' && !isVersion(value)) {
      fields.push({ path: field, code: 'type' });
    }
  }
  if (fields.length > 0) return roleRefusal({ code: 'validation.failed', fields });
  return {
    name: record.name as string,
    permissionKeys: record.permissionKeys,
    ...(withVersion ? { expectedVersion: record.expectedVersion as number } : {}),
  };
}

/**
 * The body of delete: JSON `{expectedVersion}` only (the panel relay forwards no query on DELETE).
 * The confirmation of "Update team access" sends its one number the same way, as `revision`.
 */
export function roleVersionBody(
  request: Request,
  body: unknown,
  field: 'expectedVersion' | 'revision' = 'expectedVersion',
): number | HttpException {
  // No body at all is a missing version (400), not an unsupported media type.
  const sent = request.headers['content-type'] !== undefined;
  if (sent && request.is('application/json') !== 'application/json') {
    return fail(415, 'request.body-unsupported');
  }
  const parsed = sent ? body : {};
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return roleRefusal({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const record = parsed as Record<string, unknown>;
  const fields: { path: string; code: string }[] = Object.keys(record)
    .filter((key) => key !== field)
    .sort()
    .slice(0, MAX_ECHOED)
    .map((key) => ({ path: key.slice(0, 32), code: 'unknown-field' }));
  const value = Object.hasOwn(record, field) ? record[field] : undefined;
  if (value === undefined) fields.push({ path: field, code: 'required' });
  else if (!isVersion(value)) fields.push({ path: field, code: 'type' });
  if (fields.length > 0) return roleRefusal({ code: 'validation.failed', fields });
  return value as number;
}

/** The catalogue as JSON: exactly the declared fields, in a fixed order. */
export function catalogueView(catalogue: Omit<PlatformRoleCatalogue, 'review'>): RoleCatalogueView {
  return {
    items: catalogue.items.map((role) => ({
      roleId: role.roleId,
      kind: role.kind,
      seedCode: role.seedCode,
      name: role.name,
      permissionCount: role.permissionCount,
      permissionKeys: [...role.permissionKeys],
      grantable: role.grantable,
      sensitive: role.sensitive,
      version: role.version,
      actions: { edit: { ...role.actions.edit }, delete: { ...role.actions.delete } },
    })),
    keys: catalogue.keys.map(({ key, protected: isProtected, grantable }) => ({
      key,
      protected: isProtected,
      grantable,
    })),
  };
}
