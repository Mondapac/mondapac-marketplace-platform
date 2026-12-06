import { encodeAuditFields } from '@mondapac/shared-kernel';
import type { AuditActionDefinition } from '@mondapac/shared-kernel';
import { SETTINGS_AUDIT_ACTIONS } from '../domain/audit';
import { SETTING_DEFINITIONS, type SettingDefinition } from '../domain/definitions';
import { changeEntry } from './settings-flow';

// The real audit writer (prisma-audit-writer.ts) refuses an entry whose target id is not in its
// action's enum, or whose before/after does not match the declared fields, and the change's unit
// then rolls back: the setting cannot be saved. The unit fakes record any entry, so this guard
// builds the entry of every setting definition and checks it the way the writer does.

const permissionKeys = { isKnownPermissionKey: () => false };

/** Values each definition can be saved with: its default, its safe value, its list and bounds. */
function valuesOf(definition: SettingDefinition): readonly string[] {
  const values = new Set<string>([definition.defaultValue, definition.safeValue]);
  for (const value of definition.values) values.add(value);
  if (definition.integer !== undefined) {
    values.add(String(definition.integer.min));
    values.add(String(definition.integer.max));
  }
  return [...values];
}

function refusalOf(definition: SettingDefinition, was: string, next: string): string | null {
  const entry = changeEntry(definition, was, next, 1);
  const action = (SETTINGS_AUDIT_ACTIONS as readonly AuditActionDefinition[]).find(
    (candidate) => candidate.action === entry.action,
  );
  if (action === undefined) return `action ${entry.action} not registered`;
  const target = action.targetId;
  const targetOk =
    typeof entry.targetId === 'string' &&
    (target.kind === 'id' || target.values.includes(entry.targetId));
  if (!targetOk) return `target id ${String(entry.targetId)} not in ${entry.action}`;
  for (const side of ['before', 'after'] as const) {
    const fields = action[side];
    if (fields === null) continue;
    const encoded = encodeAuditFields(fields, entry[side], permissionKeys);
    if (!encoded.ok) {
      return `${side}.${encoded.error.field ?? '?'} ${encoded.error.problem} (${was} -> ${next})`;
    }
  }
  return null;
}

describe('settings audit entries', () => {
  it('builds an entry the audit writer accepts for every setting and every allowed value', () => {
    const refused: string[] = [];
    for (const definition of SETTING_DEFINITIONS) {
      for (const was of valuesOf(definition)) {
        for (const next of valuesOf(definition)) {
          const refusal = refusalOf(definition, was, next);
          if (refusal !== null) refused.push(`${definition.code}: ${refusal}`);
        }
      }
    }
    expect(refused).toEqual([]);
  });
});
