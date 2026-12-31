import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditActionDescription } from '@mondapac/shared-kernel';
import { MANIFEST } from '@mondapac/translation-kit/manifest';
import {
  AuditLogDirectory,
  type AuditLogView,
} from '../../src/modules/security/application/audit-log-directory';
import type { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import {
  areaOfAuditAction,
  AUDIT_ACTIONS_WITH_KIND,
  AUDIT_ACTION_KINDS,
  AUDIT_AREAS,
  kindOfAuditAction,
} from '../../src/modules/security/domain/audit-areas';
import { AUDIT_ACTION_LABELS } from '../../src/modules/security/infrastructure/audit-action-labels';

// The words of the audit log (Audit log upgrade, PR 1.2). Every action of the checked-in catalogue
// has a label, one area and a kind; every target type and every changed field has a name. They are
// texts of the admin panel (apps/admin/messages/en.json, `code-words`), read here through the
// manifest the API is built with. A new action, target type or field without words fails here; so
// does a text of an action that is gone.
//
// A label reads "<past-tense verb> a/the <object>" and says neither who did it nor "was": the page
// shows the actor beside it.

const SNAPSHOT = JSON.parse(
  readFileSync(path.join(__dirname, 'audit-action-catalogue.snapshot.json'), 'utf8'),
) as readonly AuditActionDescription[];
const ACTIONS = SNAPSHOT.map((entry) => entry.action);

const textsUnder = (section: string): ReadonlyMap<string, string> => {
  const prefix = `admin-panel.code-words.${section}.`;
  return new Map(
    MANIFEST.keys
      .filter(({ key }) => key.startsWith(prefix))
      .map(({ key, english }) => [key.slice(prefix.length), english]),
  );
};

/** `holdDaysCarrier` as `hold-days-carrier`, like `wordKey` of apps/admin/src/shared/code-words.ts. */
const wordKey = (code: string): string =>
  code
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replaceAll('_', '-')
    .toLowerCase();

const duplicates = (values: readonly string[]): string[] =>
  values.filter((value, index) => values.indexOf(value) !== index);

describe('the words of the audit log', () => {
  it('label every action once, with one area and a kind, and no action that is gone', () => {
    expect(ACTIONS.length).toBeGreaterThan(700);
    expect(ACTIONS.filter((action) => areaOfAuditAction(action) === null)).toEqual([]);
    expect(Object.keys(AUDIT_ACTION_LABELS).sort()).toEqual([...ACTIONS].sort());
    expect([...textsUnder('action').keys()].sort()).toEqual([...ACTIONS].sort());
    const words = Object.values(AUDIT_ACTION_LABELS);
    expect(duplicates(words.map(({ label }) => label))).toEqual([]);
    // No area or kind is offered as a filter that can never find a row.
    expect(new Set(words.map(({ area }) => area))).toEqual(new Set(AUDIT_AREAS));
    expect(new Set(words.map(({ kind }) => kind))).toEqual(new Set(AUDIT_ACTION_KINDS));
  });

  it('start with a past-tense verb and hold no code and no full stop', () => {
    const irregular =
      /^(?:Could not|Chose|Found|Gave|Held|Hid|Put|Ran|Read|Reset|Sent|Set|Took (?:back|down)|Undid|Withdrew) /;
    const wrong = Object.entries(AUDIT_ACTION_LABELS).filter(
      ([, { label }]) =>
        !(/^[A-Z][a-z]+ed /.test(label) || irregular.test(label)) ||
        /[.{}<>_]|—/.test(label) ||
        label.length > 80,
    );
    expect(wrong.map(([action, { label }]) => `${action}: ${label}`)).toEqual([]);
  });

  it('mark a view, an export and a refusal as what they are', () => {
    expect(AUDIT_ACTIONS_WITH_KIND.filter((action) => !ACTIONS.includes(action))).toEqual([]);
    const verbs = {
      view: /(?:^|-)(?:viewed|revealed|read|downloaded|download|looked)(?:-|$)|^evidence-open$/,
      export: /(?:^|-)exported$/,
      refusal: /(?:^|-)(?:refused|refusals|failed|stopped-by)(?:-|$)/,
    };
    // An admin rejected a customer referral: the code says "refused", the platform refused nothing.
    const decisions = ['promotions.referral.refused'];
    const wrong = ACTIONS.filter((action) => {
      const verb = action.split('.').at(-1)!;
      const kind = kindOfAuditAction(action);
      if (verbs.export.test(verb)) return kind !== 'export';
      if (verbs.view.test(verb)) return kind !== 'view' && kind !== 'export';
      return verbs.refusal.test(verb) && !decisions.includes(action) && kind !== 'refusal';
    });
    expect(wrong).toEqual([]);
    const starts = Object.values(AUDIT_ACTION_LABELS).filter(
      ({ label, kind }) =>
        /^Exported /.test(label) !== (kind === 'export' && !label.startsWith('Downloaded ')) ||
        /^(?:Refused|Could not) /.test(label) !== (kind === 'refusal') ||
        (/^(?:Viewed|Read) /.test(label) && kind !== 'view'),
    );
    expect(starts).toEqual([]);
  });

  it('name every target type once, and none that is gone', () => {
    const names = textsUnder('target-type');
    const targets = [...new Set(SNAPSHOT.map((entry) => entry.targetType))].sort();
    expect(targets.length).toBeGreaterThan(190);
    expect([...names.keys()].sort()).toEqual(targets);
    expect(duplicates([...names.values()])).toEqual([]);
  });

  it('name every changed field, and no two fields of one action alike', () => {
    const own = textsUnder('audit-field');
    const shared = textsUnder('field');
    const nameOf = (field: string) => own.get(wordKey(field)) ?? shared.get(wordKey(field));
    const fieldsOf = (entry: AuditActionDescription) => [
      ...new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})]),
    ];
    const fields = new Set(SNAPSHOT.flatMap(fieldsOf));
    expect(fields.size).toBeGreaterThan(700);
    expect([...fields].filter((field) => nameOf(field) === undefined)).toEqual([]);
    const keys = new Set([...fields].map(wordKey));
    expect(keys.size).toBe(fields.size);
    expect([...own.keys()].filter((key) => !keys.has(key))).toEqual([]);
    expect(
      SNAPSHOT.flatMap((entry) =>
        duplicates(fieldsOf(entry).map((field) => nameOf(field) ?? field)).map(
          (name) => `${entry.action}: ${name}`,
        ),
      ),
    ).toEqual([]);
  });

  it('name every area and every kind', () => {
    expect([...textsUnder('audit-area').keys()].sort()).toEqual([...AUDIT_AREAS].sort());
    expect([...textsUnder('audit-kind').keys()].sort()).toEqual([...AUDIT_ACTION_KINDS].sort());
  });

  it('hold the areas the views Money and Access of the audit log ask for', () => {
    const directory = new AuditLogDirectory(
      { snapshot: () => SNAPSHOT, sealed: true } as unknown as AuditActionCatalogue,
      AUDIT_ACTION_LABELS,
    );
    const of = (view: AuditLogView, text: string | null = null) =>
      directory.actionsOf({ view, module: null, area: null, action: null, text });
    for (const view of ['money', 'access'] as const) {
      expect(AUDIT_AREAS).toContain(view);
      expect(of(view)).toEqual(ACTIONS.filter((action) => areaOfAuditAction(action) === view));
    }
    expect(of('views-exports')).toContain('customers.customers.exported');
    // The search reads the words the panel shows.
    expect(of('all', 'recorded the result of a refund')).toEqual(['ordering.refund.settled']);
  });

  it('find nothing for a code that is no action', () => {
    expect(AUDIT_ACTION_LABELS['constructor']).toBeUndefined();
    expect(areaOfAuditAction('settings.something-new.changed')).toBeNull();
    expect(kindOfAuditAction('settings.something-new.changed')).toBe('change');
  });
});
