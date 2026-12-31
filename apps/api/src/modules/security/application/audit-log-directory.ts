import { describeAuditAction, type AuditActionDescription } from '@mondapac/shared-kernel';
import type { AuditActionCatalogue } from '../../../platform/audit/audit-action-catalogue';

// The names of the audited actions, in memory (platform-audit.md 10). The views, the area filter
// and the text search become a list of actions here, and the database is asked for those actions;
// no text ever reaches it. The readable texts are data the module is given (`AUDIT_ACTION_LABELS`); an
// action without one, such as one that is gone, is shown by the words of its code.

export const AUDIT_LOG_VIEWS = [
  'all',
  'people',
  'system',
  'money',
  'access',
  'views-exports',
] as const;
export type AuditLogView = (typeof AUDIT_LOG_VIEWS)[number];

/** The readable text of one action. The area and the kind are the panel's filter values. */
export interface AuditActionText {
  readonly label: string;
  readonly area: string;
  /** `change`, `view`, `export` or `refusal`. */
  readonly kind: string;
}
export type AuditActionTexts = Readonly<Record<string, AuditActionText>>;
export const AUDIT_ACTION_TEXTS = Symbol('AUDIT_ACTION_TEXTS');

export interface DescribedAction {
  readonly label: string;
  /** The module that wrote the row: the first part of the action. */
  readonly module: string;
  readonly area: string | null;
  readonly kind: string;
}

/** What the pickers of the filter panel offer: codes only, in order, as the catalogue has them. */
export interface AuditLogChoices {
  readonly modules: readonly string[];
  readonly areas: readonly string[];
  readonly actions: readonly (DescribedAction & { readonly action: string })[];
  readonly targetTypes: readonly string[];
}

/** The parts of a filter that name actions; null leaves a part out. */
export interface ActionSelector {
  readonly view: AuditLogView;
  readonly module: string | null;
  readonly area: string | null;
  readonly action: string | null;
  /** Words that must all be in the label or the code, in any case. */
  readonly text: string | null;
}

/** `settings.list-paging.changed` as "Settings: list paging changed". */
function wordsOf(action: string): string {
  const [owner = '', ...rest] = action.split('.');
  const words = (text: string): string => text.replaceAll('-', ' ');
  const head = words(owner);
  return `${head.charAt(0).toUpperCase()}${head.slice(1)}: ${rest.map(words).join(' ')}`;
}

function kindOf(action: string): string {
  const verb = action.slice(action.lastIndexOf('.') + 1);
  if (/(?:^|-)(?:viewed|opened|revealed)$/.test(verb)) return 'view';
  if (/(?:^|-)exported$/.test(verb)) return 'export';
  return /(?:^|-)refused$/.test(verb) ? 'refusal' : 'change';
}

const fold = (text: string): string => text.normalize('NFKC').toLowerCase();

export class AuditLogDirectory {
  #described: ReadonlyMap<string, DescribedAction & { readonly haystack: string }> | null = null;

  constructor(
    private readonly catalogue: AuditActionCatalogue,
    private readonly texts: AuditActionTexts,
  ) {}

  /** The text of an action, also of one that is no longer registered. */
  describe(action: string): DescribedAction {
    const text = Object.hasOwn(this.texts, action) ? this.texts[action] : undefined;
    return {
      label: text?.label ?? wordsOf(action),
      module: action.slice(0, action.indexOf('.')),
      area: text?.area ?? null,
      kind: text?.kind ?? kindOf(action),
    };
  }

  /** The declared kinds of an action's fields in the catalogue's words; none for an unknown one. */
  kindsOf(action: string): Pick<AuditActionDescription, 'before' | 'after'> {
    const definition = this.catalogue.get(action);
    return definition === undefined
      ? { before: null, after: null }
      : describeAuditAction(definition);
  }

  isAction(action: string): boolean {
    return this.#all().has(action);
  }
  isModule(module: string): boolean {
    return [...this.#all().values()].some((action) => action.module === module);
  }
  isArea(area: string): boolean {
    return [...this.#all().values()].some((action) => action.area === area);
  }
  isTargetType(targetType: string): boolean {
    return this.catalogue.declaresTargetType(targetType);
  }

  /** Every registered action with its module, area and record types: what `parseFilter` accepts. */
  choices(): AuditLogChoices {
    const actions = [...this.#all()].map(([action, { label, module, area, kind }]) => ({
      action,
      label,
      module,
      area,
      kind,
    }));
    const inOrder = (codes: readonly (string | null)[]): readonly string[] =>
      [...new Set(codes.filter((code) => code !== null))].sort();
    return {
      modules: inOrder(actions.map(({ module }) => module)),
      areas: inOrder(actions.map(({ area }) => area)),
      actions,
      targetTypes: inOrder(this.catalogue.snapshot().map(({ targetType }) => targetType)),
    };
  }

  /** The actions a selector means, or null for every action (also ones no longer registered). */
  actionsOf(selector: ActionSelector): readonly string[] | null {
    const { view, module, area, action, text } = selector;
    const byView = view === 'money' || view === 'access' || view === 'views-exports';
    if (!byView && module === null && area === null && action === null && text === null) {
      return null;
    }
    const words = text === null ? [] : fold(text).split(/\s+/).filter(Boolean);
    return [...this.#all()]
      .filter(([code, described]) => {
        if ((view === 'money' || view === 'access') && described.area !== view) return false;
        if (view === 'views-exports' && !['view', 'export'].includes(described.kind)) return false;
        if (module !== null && described.module !== module) return false;
        if (area !== null && described.area !== area) return false;
        if (action !== null && code !== action) return false;
        return words.every((word) => described.haystack.includes(word));
      })
      .map(([code]) => code);
  }

  /** Built once, when the catalogue is sealed (the reader refuses before that). */
  #all() {
    if (this.#described !== null) return this.#described;
    const described = new Map(
      this.catalogue.snapshot().map(({ action }) => {
        const text = this.describe(action);
        return [action, { ...text, haystack: fold(`${text.label} ${action}`) }] as const;
      }),
    );
    if (this.catalogue.sealed) this.#described = described;
    return described;
  }
}
