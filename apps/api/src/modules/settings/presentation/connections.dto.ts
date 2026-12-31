import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { DraftedConnection } from '../application/use-cases/draft-connection.use-case';
import type { ConnectionHistoryView } from '../application/use-cases/view-connection-history.use-case';
import type { ConnectionsView } from '../application/use-cases/view-connections.use-case';
import { CONNECTION_CHECK_OUTCOMES } from '../application/use-cases/test-connection.use-case';
import { CONNECTION_CHANGE_ACTIONS } from '../domain/events';

const HINT = {
  type: String,
  nullable: true,
  description: 'The last four characters, or null when nothing may be shown.',
} as const;
const NAME = { type: String, nullable: true, description: 'Display name of the admin.' } as const;

export class ConnectionFieldBody {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: ['secret', 'identifier', 'password', 'public'] }) kind!: string;
  @ApiProperty(HINT) hint!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The whole value in use, of a public field alone; null for every other kind.',
  })
  value!: string | null;
  @ApiProperty({ description: 'true: a first save may leave it blank.' }) optional!: boolean;
  @ApiProperty({ description: 'Whether the values in use have one; only the server may lack one.' })
  set!: boolean;
  @ApiProperty({ description: 'Whether the service signs its events with it.' })
  webhook!: boolean;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the first event signed with the value in use came; null while none has.',
  })
  firstEventAt!: string | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Until when events signed with the webhook secret before the change count too.',
  })
  overlapUntil!: string | null;
}

export class ConnectionSubjectsBody {
  @ApiProperty() restore!: string;
  @ApiProperty() remove!: string;
  @ApiProperty() leaked!: string;
  @ApiProperty() confirm!: string;
}

export class ConnectionCheckBody {
  @ApiProperty({
    enum: [...CONNECTION_CHECK_OUTCOMES],
    description: 'no-answer: nothing certain about the key.',
  })
  outcome!: string;
  @ApiProperty({ format: 'date-time' }) checkedAt!: string;
}

export class ConnectionCallbackBody {
  @ApiProperty({ type: String, nullable: true, description: 'null: the Market has none yet.' })
  address!: string | null;
}

export class TestedConnectionBody {
  @ApiProperty({ enum: [...CONNECTION_CHECK_OUTCOMES] }) outcome!: string;
}

export class ConnectionBody {
  @ApiProperty({ description: 'The code of the outside service, e.g. abn-lookup.' })
  service!: string;
  @ApiProperty({ enum: ['site', 'market'], description: 'site: one set for every Market.' })
  scope!: string;
  @ApiProperty({ description: '0 until the panel held it once; sent back with each change.' })
  version!: number;
  @ApiProperty({
    enum: ['panel', 'server', 'none'],
    description: 'Where the values in use come from. The server counts only while version is 0.',
  })
  source!: string;
  @ApiProperty({
    enum: ['not-set', 'removed', 'unreadable', 'starting', 'not-offered'],
    nullable: true,
  })
  reason!: string | null;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      "Whether an admin confirmed that the key in force belongs to Mondapac's own account; until " +
      'then the service cannot use it. Null: nothing to confirm.',
  })
  accountConfirmed!: boolean | null;
  @ApiProperty({ description: 'Whether a new key needs that confirmation.' })
  needsAccount!: boolean;
  @ApiProperty({ type: [ConnectionFieldBody] }) fields!: ConnectionFieldBody[];
  @ApiProperty({ enum: [...CONNECTION_CHANGE_ACTIONS], nullable: true }) lastAction!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) updatedAt!: string | null;
  @ApiProperty(NAME) updatedBy!: string | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Until when the set before the last change can be restored.',
  })
  restorableUntil!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string', nullable: true },
    nullable: true,
    description: 'The last four characters of what a restore brings back, by field.',
  })
  restorableHints!: Record<string, string | null> | null;
  @ApiProperty({
    enum: ['on', 'off', 'always'],
    description: "Whether the service's own switch, on its page, is on. A key never moves it.",
  })
  inUse!: string;
  @ApiProperty({
    type: ConnectionCallbackBody,
    nullable: true,
    description: "The Market's address to register with the service; null: the service needs none.",
  })
  callback!: ConnectionCallbackBody | null;
  @ApiProperty({ description: 'Whether entered values are tested before they are saved.' })
  tested!: boolean;
  @ApiProperty({ description: 'Whether the values in use can be tested now.' })
  testable!: boolean;
  @ApiProperty({
    description:
      'True: nothing is saved or restored for it without an answer of the service to the test; ' +
      '`acceptUnchecked` has no effect.',
  })
  mustAnswer!: boolean;
  @ApiProperty({ type: ConnectionCheckBody, nullable: true })
  check!: ConnectionCheckBody | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why nothing can be saved here: settings.connections-no-key-store, ' +
      'settings.connection-high-risk, settings.connection-shared-by-markets, ' +
      'settings.connection-not-offered, settings.connection-account-not-set, ' +
      'settings.connection-server-only, ' +
      'settings.connection-server-not-ready, or null.',
  })
  blockedBy!: string | null;
  @ApiProperty({
    type: ConnectionSubjectsBody,
    description: 'What the two-step code of each action is asked for.',
  })
  subjects!: ConnectionSubjectsBody;
}

export class ConnectionsBody {
  @ApiProperty({
    enum: ['none', 'file', 'kms'],
    description: 'What protects the saved keys. file: a pilot on one computer; live keys refused.',
  })
  storage!: string;
  @ApiProperty({ type: [ConnectionBody] }) services!: ConnectionBody[];
}

export class ConnectionHistoryRowBody {
  @ApiProperty() version!: number;
  @ApiProperty({ enum: [...CONNECTION_CHANGE_ACTIONS] }) action!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string', nullable: true },
    nullable: true,
    description: 'The last four characters by field; null after a removal.',
  })
  hints!: Record<string, string | null> | null;
  @ApiProperty({ format: 'date-time' }) changedAt!: string;
  @ApiProperty(NAME) changedBy!: string | null;
}

export class ConnectionHistoryBody {
  @ApiProperty({ type: [ConnectionHistoryRowBody] }) changes!: ConnectionHistoryRowBody[];
}

export class DraftConnectionRequest {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'The values by field. A field left out or blank keeps the saved value.',
  })
  values!: Record<string, string>;
  @ApiProperty({ description: 'The version the admin saw; a stale edit is refused (409).' })
  expectedVersion!: number;
  @ApiPropertyOptional({
    description: 'true: save although the service gave no answer. Refused values are never saved.',
  })
  acceptUnchecked?: boolean;
}

export class DraftedConnectionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'What the two-step code is asked for.' }) subject!: string;
  @ApiProperty({ format: 'date-time', description: 'After it the values are erased.' })
  expiresAt!: string;
}

export class ConnectionCommandRequest {
  @ApiProperty({ description: 'The version the admin saw; a stale edit is refused (409).' })
  expectedVersion!: number;
}

export class RestoreConnectionRequest extends ConnectionCommandRequest {
  @ApiPropertyOptional({ description: 'true: restore although the service gave no answer.' })
  acceptUnchecked?: boolean;
}

export class ChangedConnectionBody {
  @ApiProperty() service!: string;
  @ApiProperty() version!: number;
}

export const connectionsBody = (view: ConnectionsView): ConnectionsBody => ({
  storage: view.storage,
  services: view.services.map(
    ({ updatedAt, restorableUntil, restorableHints, check, fields, ...service }) => ({
      ...service,
      fields: fields.map(({ firstEventAt, overlapUntil, ...field }) => ({
        ...field,
        firstEventAt: firstEventAt?.toString() ?? null,
        overlapUntil: overlapUntil?.toString() ?? null,
      })),
      updatedAt: updatedAt?.toString() ?? null,
      restorableUntil: restorableUntil?.toString() ?? null,
      restorableHints: restorableHints === null ? null : { ...restorableHints },
      check: check === null ? null : { ...check, checkedAt: check.checkedAt.toString() },
    }),
  ),
});

export const connectionHistoryBody = (
  rows: readonly ConnectionHistoryView[],
): ConnectionHistoryBody => ({
  changes: rows.map(({ version, action, hints, changedAt, changedBy }) => ({
    ...{ version, action, changedBy },
    hints: hints === null ? null : { ...hints },
    changedAt: changedAt.toString(),
  })),
});

export const draftedConnectionBody = (draft: DraftedConnection): DraftedConnectionBody => ({
  id: draft.id,
  subject: draft.subject,
  expiresAt: draft.expiresAt.toString(),
});
