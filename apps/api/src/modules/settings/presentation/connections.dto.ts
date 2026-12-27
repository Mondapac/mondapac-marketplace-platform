import { ApiProperty } from '@nestjs/swagger';
import type { DraftedConnection } from '../application/use-cases/draft-connection.use-case';
import type { ConnectionHistoryView } from '../application/use-cases/view-connection-history.use-case';
import type { ConnectionsView } from '../application/use-cases/view-connections.use-case';
import { CONNECTION_CHANGE_ACTIONS } from '../domain/events';

const HINT = {
  type: String,
  nullable: true,
  description: 'The last four characters, or null when nothing may be shown.',
} as const;
const NAME = { type: String, nullable: true, description: 'Display name of the admin.' } as const;

export class ConnectionFieldBody {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: ['secret', 'identifier', 'password'] }) kind!: string;
  @ApiProperty(HINT) hint!: string | null;
}

export class ConnectionSubjectsBody {
  @ApiProperty() restore!: string;
  @ApiProperty() remove!: string;
  @ApiProperty() leaked!: string;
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
  @ApiProperty({ enum: ['not-set', 'removed', 'unreadable', 'starting'], nullable: true })
  reason!: string | null;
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
    type: String,
    nullable: true,
    description:
      'Why nothing can be saved here: settings.connections-no-key-store, ' +
      'settings.connection-shared-by-markets, or null.',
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

export class ChangedConnectionBody {
  @ApiProperty() service!: string;
  @ApiProperty() version!: number;
}

export const connectionsBody = (view: ConnectionsView): ConnectionsBody => ({
  storage: view.storage,
  services: view.services.map(({ updatedAt, restorableUntil, fields, ...service }) => ({
    ...service,
    fields: [...fields],
    updatedAt: updatedAt?.toString() ?? null,
    restorableUntil: restorableUntil?.toString() ?? null,
  })),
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
