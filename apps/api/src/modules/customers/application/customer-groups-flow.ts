import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  CustomerGroupChanged,
  CustomerGroupCreated,
  CustomerGroupMembersChanged,
  ruleAuditOf,
} from '../domain/audit';
import {
  parseGroupRule,
  RULE_GROUPS_PER_MARKET_MAX,
  sameRule,
  type CustomerGroupRule,
} from '../domain/customer-group-rule';
import {
  GROUP_BULK_IDS_MAX,
  GROUP_BULK_MATCHING_MAX,
  GROUP_KINDS,
  GROUPS_PER_MARKET_MAX,
  parseGroupDescription,
  parseGroupName,
  type CustomerGroup,
  type CustomerGroupKind,
  type CustomerGroupWithCount,
} from '../domain/customer-groups';
import type { TimelineEntry } from '../domain/customer-timeline';
import type { GroupLiveUse } from '../contracts/group-usage';
import { resolveStandingFilters } from './customer-standing';
import type { CustomerManagementDependencies } from './customer-management-dependencies';
import {
  adminAccountOf,
  invalidField,
  isRecord,
  selectorOfRequest,
  type ListValidationFailure,
} from './customer-list-flow';

// The admin's customer groups (phase 2, PR 2a; groups with a rule: marketing plan PR 5.2). Plain
// functions: use cases cannot extend one another. Every write is audited (ids and codes only) and runs in one unit; the members of a
// bulk change get a timeline entry each, in the same unit.

export type GroupFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'customers.group-not-found' }
  | { readonly code: 'customers.group-name-taken' }
  | { readonly code: 'customers.group-limit-reached'; readonly max: number }
  | { readonly code: 'customers.group-archived' }
  /** The members of a group with a rule follow from it: nobody is added or removed by hand. */
  | { readonly code: 'customers.group-has-rule' }
  | { readonly code: 'customers.conflict' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number }
  | ListValidationFailure;

/** A group as the admin pages show it. */
export interface CustomerGroupView {
  readonly groupId: string;
  readonly name: string;
  readonly description: string | null;
  readonly kind: CustomerGroupKind;
  /** The conditions of a rule group; null for a manual one. */
  readonly rule: CustomerGroupRule | null;
  readonly archived: boolean;
  readonly archivedAt: string | null;
  /**
   * The members; of a rule group the customers who meet its rule now, null where they were not
   * counted (each group costs a query: see {@link listGroups}).
   */
  readonly memberCount: number | null;
  readonly createdByAccountId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  /**
   * Only on the answer of an archive (phase 2b) and of a change of the rule: whether a live
   * promotion's customer-group segment still names the group (`some`), none does, or it could not
   * be checked (`unknown`). Advisory: the change is done either way. Such a promotion matches
   * nobody once the group is archived, and the new members once its rule changed.
   */
  readonly liveSegmentUse?: GroupLiveUse;
}

export const groupView = (group: CustomerGroupWithCount): CustomerGroupView => ({
  groupId: group.id,
  name: group.name,
  description: group.description,
  kind: group.kind,
  rule: group.rule,
  archived: group.archivedAt !== null,
  archivedAt: group.archivedAt === null ? null : group.archivedAt.toString(),
  memberCount: group.memberCount,
  createdByAccountId: group.createdByAccountId,
  createdAt: group.createdAt.toString(),
  updatedAt: group.updatedAt.toString(),
  version: group.version,
});

/** A group id from a request: text that is no id is the same `group-not-found`. */
export function groupIdOf(value: unknown): Id<'CustomerGroup'> | null {
  if (typeof value !== 'string') return null;
  const parsed = parseId<'CustomerGroup'>(value);
  return parsed !== null && parsed.ok ? parsed.value : null;
}

function closed(
  input: unknown,
  keys: readonly string[],
): Result<Record<string, unknown>, ListValidationFailure> {
  if (!isRecord(input)) return invalidField('body', 'type');
  for (const key of Object.keys(input)) {
    if (!keys.includes(key)) return invalidField(key, 'unknown');
  }
  return ok(input);
}

/** The view with the customers who meet a rule group's rule now, in the open read-only unit. */
async function countedView(
  deps: CustomerManagementDependencies,
  context: CallContext,
  group: CustomerGroupWithCount,
): Promise<CustomerGroupView> {
  const view = groupView(group);
  if (group.kind !== 'rule') return view;
  // A rule this version cannot read matches nobody.
  const memberCount =
    group.rule === null
      ? 0
      : await deps.groups.countMatching(context.market, group.rule, deps.clock.now());
  return { ...view, memberCount };
}

/** {@link countedView} after a write committed: the count holds no lock, and may fail alone. */
async function countedAfterwards(
  deps: CustomerManagementDependencies,
  context: CallContext,
  group: CustomerGroupWithCount,
): Promise<CustomerGroupView> {
  // The group is saved: a count that fails or throws must not read as a refused save.
  const read = await deps.unitOfWork
    .run<CustomerGroupView, GroupFailure>(
      context.market,
      async () => ok(await countedView(deps, context, group)),
      { readOnly: true },
    )
    .catch(() => null);
  return read?.ok === true ? read.value : groupView(group);
}

/**
 * Every group of the Market, live ones first, with the members of the manual groups. With
 * `counts: 'live'` also those of the live rule groups, one query each: for the Groups page only,
 * not for the pickers that need a name.
 */
export async function listGroups(
  deps: CustomerManagementDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<{ readonly items: readonly CustomerGroupView[] }, GroupFailure>> {
  if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
  const body = closed(input, ['counts']);
  if (!body.ok) return body;
  const counts = body.value['counts'];
  if (counts !== undefined && counts !== 'live') return invalidField('counts', 'unknown');
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const items: CustomerGroupView[] = [];
      for (const group of await deps.groups.list(context.market)) {
        items.push(
          counts === 'live' && group.archivedAt === null
            ? await countedView(deps, context, group)
            : groupView(group),
        );
      }
      return ok({ items });
    },
    { readOnly: true },
  );
  return read.ok ? read : err({ code: 'access.unavailable' });
}

/** One group, for the members page's header. */
export async function viewGroup(
  deps: CustomerManagementDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<CustomerGroupView, GroupFailure>> {
  if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
  const body = closed(input, ['groupId']);
  if (!body.ok) return body;
  const groupId = groupIdOf(body.value['groupId']);
  if (groupId === null) return err({ code: 'customers.group-not-found' });
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const group = await deps.groups.find(context.market, groupId);
      return ok(group === null ? null : await countedView(deps, context, group));
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  return read.value === null ? err({ code: 'customers.group-not-found' }) : ok(read.value);
}

/** The `kind` and `rule` of a new group: a rule exactly for the kind `rule`. */
function kindAndRule(
  body: Record<string, unknown>,
): Result<
  { readonly kind: CustomerGroupKind; readonly rule: CustomerGroupRule | null },
  ListValidationFailure
> {
  const kind = GROUP_KINDS.find((known) => known === (body['kind'] ?? 'manual'));
  if (kind === undefined) return invalidField('kind', 'unknown');
  if (kind === 'manual') {
    return body['rule'] === undefined || body['rule'] === null
      ? ok({ kind, rule: null })
      : invalidField('rule', 'conflict');
  }
  const rule = parseGroupRule(body['rule']);
  return rule.ok ? ok({ kind, rule: rule.value }) : invalidField(rule.error.path, rule.error.code);
}

/** Whether a live promotion names the group, under the caller's own access to promotions. */
async function liveUseOf(
  deps: CustomerManagementDependencies,
  context: CallContext,
  groupId: Id<'CustomerGroup'>,
): Promise<GroupLiveUse> {
  const uses = await deps.groupUsage.liveUsesOf(context, groupId);
  return !uses.ok ? 'unknown' : uses.value > 0 ? 'some' : 'none';
}

export interface GroupPreview {
  /** The active customers who meet the conditions now. */
  readonly count: number;
  /** With a `groupId`: whether a live promotion names that group (see {@link CustomerGroupView}). */
  readonly liveSegmentUse?: GroupLiveUse;
}

/**
 * How many customers meet some conditions now, before the admin saves them (a new group, or a
 * change of the group `groupId`). A number only; writes nothing.
 */
export async function previewGroup(
  deps: CustomerManagementDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<GroupPreview, GroupFailure>> {
  if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
  const body = closed(input, ['rule', 'groupId']);
  if (!body.ok) return body;
  const rule = parseGroupRule(body.value['rule']);
  if (!rule.ok) return invalidField(rule.error.path, rule.error.code);
  let groupId: Id<'CustomerGroup'> | null = null;
  if (body.value['groupId'] !== undefined) {
    groupId = groupIdOf(body.value['groupId']);
    if (groupId === null) return err({ code: 'customers.group-not-found' });
  }
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.groups.countMatching(context.market, rule.value, deps.clock.now())),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  return ok(
    groupId === null
      ? { count: read.value }
      : { count: read.value, liveSegmentUse: await liveUseOf(deps, context, groupId) },
  );
}

/**
 * Makes a group: a name (one per Market, whatever its case), an optional description, and for the
 * kind `rule` its conditions. The kind never changes afterwards.
 */
export async function createGroup(
  deps: CustomerManagementDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<CustomerGroupView, GroupFailure>> {
  const admin = adminAccountOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const body = closed(input, ['name', 'description', 'kind', 'rule']);
  if (!body.ok) return body;
  const name = parseGroupName(body.value['name']);
  if (!name.ok) return invalidField(name.error.path, name.error.code);
  const description = parseGroupDescription(body.value['description']);
  if (!description.ok) return invalidField(description.error.path, description.error.code);
  const members = kindAndRule(body.value);
  if (!members.ok) return members;
  const { kind, rule } = members.value;
  const now = deps.clock.now();
  const group: CustomerGroup = {
    id: deps.ids.next<'CustomerGroup'>(),
    name: name.value,
    description: description.value,
    kind,
    rule,
    archivedAt: null,
    createdByAccountId: admin,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  const written = await deps.unitOfWork.run<CustomerGroup, GroupFailure>(
    context.market,
    async () => {
      if ((await deps.groups.count(context.market)) >= GROUPS_PER_MARKET_MAX) {
        return err({ code: 'customers.group-limit-reached', max: GROUPS_PER_MARKET_MAX });
      }
      if (
        kind === 'rule' &&
        (await deps.groups.count(context.market, 'rule')) >= RULE_GROUPS_PER_MARKET_MAX
      ) {
        return err({ code: 'customers.group-limit-reached', max: RULE_GROUPS_PER_MARKET_MAX });
      }
      if ((await deps.groups.insert(context.market, group)) === 'name-taken') {
        return err({ code: 'customers.group-name-taken' });
      }
      if (rule !== null) {
        const entry = { groupId: group.id, version: 1, rule, setAt: now };
        await deps.groups.recordRule(context.market, entry);
      }
      await deps.audit.record(
        context,
        CustomerGroupCreated.entry(group.id, {
          after: { kind, version: 1, ...ruleAuditOf(rule) },
        }),
      );
      return ok(group);
    },
    // The count and the insert are one decision: two admins at the limit do not both pass.
    { isolation: 'serializable' },
  );
  if (!written.ok) return written;
  return ok(
    await countedAfterwards(deps, context, { ...group, memberCount: rule === null ? 0 : null }),
  );
}

/**
 * Renames, describes, archives or restores a group, or changes a rule group's conditions, under the version the admin saw
 * (`expectedVersion`; a stale one is `customers.conflict`). Only the fields given change; the same
 * values again change nothing and write no row.
 */
export async function updateGroup(
  deps: CustomerManagementDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<CustomerGroupView, GroupFailure>> {
  if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
  const body = closed(input, [
    'groupId',
    'expectedVersion',
    'name',
    'description',
    'archived',
    'rule',
  ]);
  if (!body.ok) return body;
  const groupId = groupIdOf(body.value['groupId']);
  if (groupId === null) return err({ code: 'customers.group-not-found' });
  const expected = body.value['expectedVersion'];
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 1) {
    return invalidField('expectedVersion', 'range');
  }
  let name: string | null = null;
  if (body.value['name'] !== undefined) {
    const parsed = parseGroupName(body.value['name']);
    if (!parsed.ok) return invalidField(parsed.error.path, parsed.error.code);
    name = parsed.value;
  }
  let description: { readonly value: string | null } | null = null;
  if (body.value['description'] !== undefined) {
    const parsed = parseGroupDescription(body.value['description']);
    if (!parsed.ok) return invalidField(parsed.error.path, parsed.error.code);
    description = { value: parsed.value };
  }
  const archived = body.value['archived'];
  if (archived !== undefined && typeof archived !== 'boolean') {
    return invalidField('archived', 'type');
  }
  let rule: CustomerGroupRule | null = null;
  if (body.value['rule'] !== undefined) {
    const parsed = parseGroupRule(body.value['rule']);
    if (!parsed.ok) return invalidField(parsed.error.path, parsed.error.code);
    rule = parsed.value;
  }
  // Whether something of another module (a live promotion's segment) still names the group, read
  // before the unit (the owner's own read and access check), for an archive or a change of the rule.
  const liveUse =
    archived === true || rule !== null ? await liveUseOf(deps, context, groupId) : null;
  const now = deps.clock.now();
  interface Written {
    readonly group: CustomerGroupWithCount;
    readonly tellUse: boolean;
  }
  const written = await deps.unitOfWork.run<Written, GroupFailure>(context.market, async () => {
    const group = await deps.groups.find(context.market, groupId);
    if (group === null) return err({ code: 'customers.group-not-found' });
    if (group.version !== expected) return err({ code: 'customers.conflict' });
    // The kind is fixed: a manual group gets no conditions.
    if (rule !== null && group.kind !== 'rule') return invalidField('rule', 'conflict');
    const nextRule = rule ?? group.rule;
    const ruleChanged = !sameRule(nextRule, group.rule);
    const nextName = name ?? group.name;
    const nextDescription = description === null ? group.description : description.value;
    const wasArchived = group.archivedAt !== null;
    const nextArchivedAt =
      archived === undefined || archived === wasArchived ? group.archivedAt : archived ? now : null;
    const renamed = nextName !== group.name;
    const describedChanged = nextDescription !== group.description;
    const archiving = !wasArchived && nextArchivedAt !== null;
    if (!renamed && !describedChanged && !ruleChanged && nextArchivedAt === group.archivedAt) {
      return ok({ group, tellUse: false });
    }
    const changed = await deps.groups.update(context.market, {
      id: groupId,
      expectedVersion: expected,
      name: nextName,
      description: nextDescription,
      rule: nextRule,
      archivedAt: nextArchivedAt,
      updatedAt: now,
    });
    if (changed === 'stale') return err({ code: 'customers.conflict' });
    if (changed === 'name-taken') return err({ code: 'customers.group-name-taken' });
    if (ruleChanged && nextRule !== null) {
      const entry = { groupId, version: group.version + 1, rule: nextRule, setAt: now };
      await deps.groups.recordRule(context.market, entry);
    }
    await deps.audit.record(
      context,
      CustomerGroupChanged.entry(groupId, {
        before: { version: group.version, archived: wasArchived, ...ruleAuditOf(group.rule) },
        after: {
          version: group.version + 1,
          archived: nextArchivedAt !== null,
          renamed,
          describedChanged,
          ruleChanged,
          ...ruleAuditOf(nextRule),
          liveSegmentUse: archiving || ruleChanged ? (liveUse ?? 'unknown') : 'not-checked',
        },
      }),
    );
    const next: CustomerGroupWithCount = {
      ...group,
      name: nextName,
      description: nextDescription,
      rule: nextRule,
      archivedAt: nextArchivedAt,
      updatedAt: now,
      version: group.version + 1,
    };
    return ok({ group: next, tellUse: archiving || ruleChanged });
  });
  if (!written.ok) return written;
  const { group, tellUse } = written.value;
  const view = await countedAfterwards(deps, context, group);
  return ok(tellUse ? { ...view, liveSegmentUse: liveUse ?? 'unknown' } : view);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function namedIds(
  value: unknown,
): Result<
  readonly Id<'Account'>[],
  ListValidationFailure | { code: 'batch.too-large'; max: number }
> {
  if (!Array.isArray(value)) return invalidField('ids', 'type');
  if (value.length === 0) return invalidField('ids', 'required');
  if (value.length > GROUP_BULK_IDS_MAX)
    return err({ code: 'batch.too-large', max: GROUP_BULK_IDS_MAX });
  const out = new Set<string>();
  for (const part of value as unknown[]) {
    if (typeof part !== 'string' || !UUID.test(part)) return invalidField('ids', 'format');
    out.add(part);
  }
  return ok([...out] as Id<'Account'>[]);
}

export interface MembersChangeOutput {
  /** The customers the call added or removed (already-members and non-members are skipped). */
  readonly changed: number;
  /** The customers the call named or matched. */
  readonly requested: number;
}

/**
 * Adds customers to a group, or removes them: by `ids` (at most 1000, the page's selection) or by
 * the Customers list's `view`, `q` and `filters` ("select all matching", at most 10,000; more is
 * refused whole with the total). An archived group takes no new members, and a group with a rule
 * takes and loses none by hand. An id that is no
 * customer of the Market is skipped. One unit: the change, the audit row (how many, and how they
 * were picked) and a timeline entry for each customer changed.
 */
export async function changeMembers(
  deps: CustomerManagementDependencies,
  context: CallContext,
  change: 'add' | 'remove',
  input: unknown,
): Promise<Result<MembersChangeOutput, GroupFailure>> {
  const admin = adminAccountOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const body = closed(input, ['groupId', 'ids', 'view', 'q', 'filters']);
  if (!body.ok) return body;
  const groupId = groupIdOf(body.value['groupId']);
  if (groupId === null) return err({ code: 'customers.group-not-found' });
  const byIds = body.value['ids'] !== undefined;
  if (byIds && ['view', 'q', 'filters'].some((key) => body.value[key] !== undefined)) {
    return invalidField('ids', 'conflict');
  }
  let named: readonly Id<'Account'>[] | null = null;
  if (byIds) {
    const parsed = namedIds(body.value['ids']);
    if (!parsed.ok) return parsed;
    named = parsed.value;
  }
  const selector = selectorOfRequest(body.value);
  if (!selector.ok) return selector;
  const now = deps.clock.now();
  const { market } = context;
  const resolved =
    named !== null
      ? selector
      : await resolveStandingFilters(deps.standing, context, selector.value);
  if (!resolved.ok) return resolved;
  // Read before the unit opens: "select all matching" reads its day filters in this zone.
  const zone = await deps.dayZone.zoneOf(context);

  return deps.unitOfWork.run<MembersChangeOutput, GroupFailure>(market, async () => {
    const group = await deps.groups.find(market, groupId);
    if (group === null) return err({ code: 'customers.group-not-found' });
    if (group.kind === 'rule') return err({ code: 'customers.group-has-rule' });
    if (change === 'add' && group.archivedAt !== null)
      return err({ code: 'customers.group-archived' });
    let ids: readonly Id<'Account'>[];
    if (named !== null) {
      ids = named;
    } else {
      const query = { selector: resolved.value, now, zone };
      ids = await deps.listReader.ids(market, query, GROUP_BULK_MATCHING_MAX + 1);
      if (ids.length > GROUP_BULK_MATCHING_MAX) {
        const total = await deps.listReader.count(market, query);
        return err({ code: 'batch.too-large', max: GROUP_BULK_MATCHING_MAX, total });
      }
    }
    const changed =
      change === 'add'
        ? await deps.groups.addMembers(market, groupId, ids, admin, now)
        : await deps.groups.removeMembers(market, groupId, ids);
    if (changed.length > 0) {
      await deps.audit.record(
        context,
        CustomerGroupMembersChanged.entry(groupId, {
          after: {
            change: change === 'add' ? 'added' : 'removed',
            count: changed.length,
            selection: named !== null ? 'ids' : 'filter',
          },
        }),
      );
      const entries: TimelineEntry[] = changed.map((accountId) => ({
        id: deps.ids.next<'CustomerTimelineEntry'>(),
        accountId,
        occurredAt: now,
        kind: change === 'add' ? 'group-added' : 'group-removed',
        ref: { type: 'group', id: groupId },
        actorAccountId: admin,
        detail: null,
        sourceEventId: null,
      }));
      await deps.timeline.recordMany(market, entries, now);
    }
    return ok({ changed: changed.length, requested: ids.length });
  });
}
