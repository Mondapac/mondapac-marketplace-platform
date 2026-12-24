import type { SystemActionProposer } from '../../../platform/change-review/change-review';
import type { SheetWriter } from '../../../platform/list-export';
import type { PermissionProbe } from '../../../platform/list-query';
import { MEMBERSHIPS_MEMBER_GRANT, MEMBERSHIPS_PLAN_MANAGE } from '../contracts/permissions';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { BuyerDirectory, StoreSearch } from './ports/member-directory';
import type { MemberListReader } from './ports/member-list.reader';
import type { MemberMovesRepository } from './ports/member-moves.repository';

/** The keys the row actions of a member need; the list asks the gate for each one once per page. */
export const MEMBER_ROW_KEYS = [MEMBERSHIPS_MEMBER_GRANT.key, MEMBERSHIPS_PLAN_MANAGE.key] as const;

/** What the use cases of the Members list need (build PR 1.2). */
export interface MembersDependencies extends MembershipsDependencies {
  readonly list: MemberListReader;
  readonly moves: MemberMovesRepository;
  readonly buyers: BuyerDirectory;
  readonly storeSearch: StoreSearch;
  readonly proposer: SystemActionProposer;
  /** By key: {@link MEMBER_ROW_KEYS}. */
  readonly probes: Readonly<Record<string, PermissionProbe>>;
  readonly sheetWriter: SheetWriter;
}
