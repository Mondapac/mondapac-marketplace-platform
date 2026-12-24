import { parseConditionTree } from '../draft-content';
import { isRecord, type PieceContext } from '../library/piece';
import type { ProgramAudience } from '../programs';
import type { ConditionTree, VersionContent } from '../version-content';

/** What one version of a plan says about who is on it and for how long. */
export interface VersionRules {
  readonly id: string;
  /** Null for a part that cannot be read: the answer is then `unknown`. */
  readonly audience: ConditionTree | null;
  readonly entry: ConditionTree | null;
  /** Empty: the entry conditions are checked again. */
  readonly stay: ConditionTree | null;
  /** Null while a level has no end. */
  readonly lengthDays: number | null;
}

export interface PlanRules {
  readonly id: string;
  /** Higher wins. */
  readonly rank: number;
  readonly isDefault: boolean;
  /** Takes no new member and starts no new period; who is on it stays to the end. */
  readonly retired: boolean;
  /** The published version with the highest number; null: nobody can get in. */
  readonly live: VersionRules | null;
}

/** Reads a published version, which was checked as a draft but by an older library perhaps. */
export function versionRules(
  id: string,
  content: VersionContent,
  audience: ProgramAudience,
  context: PieceContext,
): VersionRules {
  const read = (part: 'audience' | 'entryConditions' | 'stayConditions') =>
    parseConditionTree(content[part], part, audience, context);
  const lifeCycle: unknown = content.lifeCycle;
  const length = isRecord(lifeCycle) ? lifeCycle.lengthDays : undefined;
  const readable = length === null || (Number.isSafeInteger(length) && (length as number) >= 1);
  return {
    id,
    // Without a length no period can be started or continued.
    audience: readable ? read('audience') : null,
    entry: read('entryConditions'),
    stay: read('stayConditions'),
    lengthDays: readable ? (length as number | null) : null,
  };
}
