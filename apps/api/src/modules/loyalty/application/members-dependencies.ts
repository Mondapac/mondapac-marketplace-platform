import type { SystemActionProposer } from '../../../platform/change-review/change-review';
import type { SheetWriter } from '../../../platform/list-export';
import type { PermissionProbe } from '../../../platform/list-query';
import type { CorrectionsRepository } from './ports/corrections.repository';
import type { MemberPeers } from './ports/member-peers';
import type { MemberPointsReader } from './ports/member-points.reader';
import type { PointsRepository } from './ports/points.repository';
import type { ProgramDependencies, ProgramFailure } from './program-dependencies';

/** What the members of the points program, their corrections and the report need (PR 6.6). */
export interface MembersDependencies extends Omit<ProgramDependencies, 'activities' | 'notice'> {
  readonly points: Pick<PointsRepository, 'lockAccount' | 'findAccount' | 'saveMovement'>;
  readonly members: MemberPointsReader;
  readonly corrections: CorrectionsRepository;
  readonly people: MemberPeers;
  readonly proposer: SystemActionProposer;
  readonly sheetWriter: SheetWriter;
  /** Whether the admin may correct points, for the actions of a row. */
  readonly mayCorrect: PermissionProbe;
}

/** Every refusal of these; the HTTP status of each is in presentation. */
export type MembersFailure =
  | ProgramFailure
  /** The Market's points program is not open. */
  | { readonly code: 'loyalty.disabled' }
  /** No customer has this account any more, or never had. */
  | { readonly code: 'loyalty.member-not-found' }
  /** Nobody corrects their own points. */
  | { readonly code: 'loyalty.own-account' }
  | { readonly code: 'loyalty.not-enough-points' }
  /** A correction of this buyer waits for a second admin already. */
  | { readonly code: 'loyalty.correction-waiting'; readonly number: number }
  /** Over a limit, and the Market has nobody to approve it. */
  | { readonly code: 'loyalty.correction-limit' }
  | { readonly code: 'idempotency.key-reused' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };
