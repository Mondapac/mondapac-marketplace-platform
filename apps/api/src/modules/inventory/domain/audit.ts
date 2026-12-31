import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import type { AuditActionDefinition } from '@mondapac/shared-kernel';

// The audited actions of inventory (Audit log upgrade, PR 4.1), registered at boot with
// `registerAuditActions('inventory', INVENTORY_AUDIT_ACTIONS)` and written through inventory's own
// AUDIT_WRITER in the unit of the change. A stock location's name, address and zone are personal data
// (a sole trader's home): a row names which of them changed, never what they say. Stock numbers are
// not here: every change of a level is a row of the stock ledger, with who made it.

/** The parts of a stock location a seller edits. */
export const SOURCE_PARTS = ['name', 'address', 'time-zone'] as const;
export type SourcePart = (typeof SOURCE_PARTS)[number];

/** A seller added a stock location. Target: the location. */
export const SourceCreatedAudit = defineAuditAction({
  action: 'inventory.source.created',
  targetType: 'inventory.source',
  actors: ['authenticated'],
  after: { sellerId: auditField.id(), addressGiven: auditField.boolean() },
});

/** A seller edited a stock location: which parts changed. Target: the location. */
export const SourceEditedAudit = defineAuditAction({
  action: 'inventory.source.edited',
  targetType: 'inventory.source',
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    changedParts: auditField.listOf(auditField.enumOf(SOURCE_PARTS), SOURCE_PARTS.length),
  },
});

/** A seller changed the order the locations fill an order in. Target: the seller's stock. */
export const SourcesReorderedAudit = defineAuditAction({
  action: 'inventory.sources.reordered',
  targetType: 'inventory.seller-inventory',
  actors: ['authenticated'],
  after: { firstSourceId: auditField.id(), locations: auditField.integer() },
});

/** Every audited action of inventory, for its module's registration. */
export const INVENTORY_AUDIT_ACTIONS: readonly AuditActionDefinition[] = Object.freeze([
  SourceCreatedAudit,
  SourceEditedAudit,
  SourcesReorderedAudit,
]);
