import type { MarketId } from '@mondapac/shared-kernel';
import type { ConnectionProbe } from './connection-probe';
import type { AppConfig } from '../config/app-config';
import type { MarketConfig } from '../market-config/market-config';

/**
 * Who shares a service's keys (ADR-0080 decision 4): `market`, each Market has its own; `site`, one
 * set for every Market of this stack.
 */
export type ConnectionScope = 'site' | 'market';

/**
 * How a field is shown after it was saved: a `secret` and an `identifier` by its last four characters,
 * a `password` not at all. Only a `public` value is answered whole: one that every visitor's browser
 * gets anyway, or that names nothing worth hiding.
 */
export type ConnectionFieldKind = 'secret' | 'identifier' | 'password' | 'public';

export interface ConnectionField {
  readonly code: string;
  readonly kind: ConnectionFieldKind;
  /** The whole value; anchored, so nothing else gets in (no line break, no space). */
  readonly pattern: RegExp;
  /** What a first save uses when the field is left blank; without one the field is required. */
  readonly fallback?: string;
  /**
   * True for a secret the service signs its events with. The one before a replacement counts beside
   * the new one for {@link OVERLAP_HOURS} hours, so no event is lost while it is changed there too.
   */
  readonly webhook?: true;
}

/** How long the signing secret before a change still counts for events (ADR-0080 decision 6.4). */
export const OVERLAP_HOURS = 24;

export interface ConnectionFieldIssue {
  /** The field's code. */
  readonly path: string;
  readonly code: string;
}

/** The values of one service, by field code. Holds secrets: never log, never return. */
export type PlainConnectionValues = Readonly<Record<string, string>>;

/**
 * One outside service whose keys an admin may keep in the panel. Declared in code, one file per
 * service in `services/`; a service that is not declared cannot be saved.
 */
export interface ConnectionService {
  /** Lower case letters, digits and hyphens, at most 40; stored, so it never changes. */
  readonly code: string;
  readonly scope: ConnectionScope;
  /** A service has a whole set of values or none: every field is entered or has its fallback. */
  readonly fields: readonly ConnectionField[];
  /** The service's own rules; the patterns are checked before, and that every secret is another value. */
  readonly check?: (values: PlainConnectionValues) => readonly ConnectionFieldIssue[];
  /**
   * The code of another service that may never share a value with this one. Said by both: a value that is
   * public in one and a secret in the other would no longer be a secret.
   */
  readonly apartFrom?: string;
  /**
   * Whether these values move real money, reach real people or read real buyers' data. Refused where
   * the wrapping key is a file on the computer (ADR-0080 decision 3). A plain `true` when that is so
   * for every value; the page then says it before anything is typed.
   */
  readonly highRisk: true | ((values: PlainConnectionValues) => boolean);
  /**
   * What the server's environment holds for the Market, or null. Counts only until the panel has held
   * the service once. It may lack a field that the service works without; the panel asks for all.
   */
  readonly serverValues: (config: AppConfig, marketId: MarketId) => PlainConnectionValues | null;
  /**
   * The Market's own address that has to be registered with the service (a redirect or webhook
   * address), shown on the page to copy; null: the Market has none yet. Absent for a service that
   * needs none.
   */
  readonly callbackAddress?: (market: MarketConfig) => string | null;
  /**
   * Whether the Market's own configuration names this service (its register, a courier it uses). Not
   * used: the panel does not offer it there, but a key stored before can still be taken away. Absent:
   * every Market uses it.
   */
  readonly usedIn?: (market: MarketConfig) => boolean;
  /**
   * Whether this server knows enough to take a new set (Stripe: whose account a key must be of);
   * absent: always. What it already uses goes on.
   */
  readonly canSave?: (config: AppConfig) => boolean;
  /**
   * True: a set is never put in force without the service's own yes, because the test also finds what
   * must not get in (a key of another account). No answer then stops a save and a restore too.
   */
  readonly mustAnswer?: true;
  /**
   * Whether this server was set up for the service; `false`: nothing can be saved for it here. Absent:
   * the service needs nothing beside its values.
   */
  readonly isServerReady?: (config: AppConfig) => boolean;
  /**
   * True where the service's keys are set in the server's environment only (Stripe's live keys, ADR-0086):
   * nothing can be saved or restored here, the server's value counts whatever is stored, and only a stored set
   * can be taken away. Absent: never.
   */
  readonly serverOnly?: (config: AppConfig) => boolean;
  /** How the values are tested; absent for a service that cannot be asked without a side effect. */
  readonly probe?: ConnectionProbe;
  /**
   * Whether this server may use the service at all; absent: always. Where it may not, nothing can be
   * saved for it and a stored set counts as none, but it can still be taken away.
   */
  readonly offered?: (config: AppConfig) => boolean;
  /**
   * True: a set entered in the panel stays off until an admin confirms that it belongs to Mondapac's
   * own account at the provider, the one whose terms were checked (ADR-0080 decision 8). Every new set
   * needs its own confirmation. The server's own value was checked by whoever put it there.
   */
  readonly accountConfirmation?: true;
}

const SERVICE_CODE = /^[a-z][a-z0-9-]{1,39}$/;
const FIELD_CODE = /^[a-z][a-z0-9-]{0,39}$/;
/** The longest value a field may have, whatever its pattern allows. */
export const MAX_CONNECTION_VALUE = 4096;

/** The declared services. Built once from code; a mistake in it stops the start. */
export class ConnectionCatalogue {
  readonly #services: ReadonlyMap<string, ConnectionService>;

  constructor(services: readonly ConnectionService[]) {
    const map = new Map<string, ConnectionService>();
    for (const service of services) {
      const fields = service.fields.map(({ code }) => code);
      if (
        !SERVICE_CODE.test(service.code) ||
        map.has(service.code) ||
        fields.length === 0 ||
        // Without a test nobody could say yes.
        (service.mustAnswer === true && service.probe === undefined) ||
        new Set(fields).size !== fields.length ||
        !fields.every((code) => FIELD_CODE.test(code)) ||
        !service.fields.every(
          ({ fallback, pattern }) => fallback === undefined || pattern.test(fallback),
        ) ||
        // Its secret before the change would go on counting while the new account waits.
        (service.accountConfirmation === true &&
          service.fields.some(({ webhook }) => webhook === true)) ||
        (service.mustAnswer === true && service.probe === undefined)
      ) {
        throw new Error(`The connection "${service.code}" is not declared well`);
      }
      map.set(service.code, service);
    }
    this.#services = map;
  }

  list(): readonly ConnectionService[] {
    return [...this.#services.values()];
  }

  find(code: unknown): ConnectionService | null {
    return typeof code === 'string' ? (this.#services.get(code) ?? null) : null;
  }
}

/** What is wrong with a whole set of values; codes and field names only, never a value. */
export function connectionIssues(
  service: ConnectionService,
  values: PlainConnectionValues,
): readonly ConnectionFieldIssue[] {
  const issues: ConnectionFieldIssue[] = [];
  for (const { code, pattern } of service.fields) {
    const value = Object.hasOwn(values, code) ? values[code]! : '';
    if (value === '') issues.push({ path: code, code: 'required' });
    else if (value.length > MAX_CONNECTION_VALUE) issues.push({ path: code, code: 'too-long' });
    else if (!pattern.test(value)) issues.push({ path: code, code: 'format' });
  }
  return issues.length > 0 ? issues : ruleIssues(service, values);
}

/**
 * The rules between the fields: a secret equals no other value, because each goes to another place (one
 * out with every call, one proves the service's events), and then the service's own.
 */
function ruleIssues(
  service: ConnectionService,
  values: PlainConnectionValues,
): readonly ConnectionFieldIssue[] {
  const { fields } = service;
  // A signing secret is named first: it is the one that no test can check.
  const secrets = [
    ...fields.filter(({ webhook }) => webhook === true),
    ...fields.filter(({ kind, webhook }) => kind === 'secret' && webhook !== true),
  ];
  const same = secrets.find(({ code }) =>
    fields.some((other) => other.code !== code && values[other.code] === values[code]),
  );
  return same === undefined
    ? (service.check?.(values) ?? [])
    : [{ path: same.code, code: 'same-as-key' }];
}

/** The fallback of each field that has one: what a first save starts from. */
export const connectionFallbacks = (service: ConnectionService): PlainConnectionValues =>
  Object.fromEntries(
    service.fields.flatMap(({ code, fallback }) =>
      fallback === undefined ? [] : [[code, fallback]],
    ),
  );

/**
 * What is wrong with new values beside the ones they replace: for {@link OVERLAP_HOURS} hours the old
 * signing secrets count too, so each of them must also pass the rules between the fields, and the new
 * ones must beside the old values (a restore brings those back).
 */
export function overlapIssues(
  service: ConnectionService,
  values: PlainConnectionValues,
  before: PlainConnectionValues,
): readonly ConnectionFieldIssue[] {
  for (const { code, webhook } of service.fields) {
    if (webhook !== true || before[code] === undefined || before[code] === values[code]) continue;
    const mixed = [
      { ...values, [code]: before[code] },
      { ...before, [code]: values[code]! },
    ];
    if (!mixed.some((set) => ruleIssues(service, set).length > 0)) continue;
    // The message goes to the new value that is in the way: another field's, or this one.
    const other = service.fields.find(
      (one) => one.code !== code && values[one.code] === before[code],
    );
    return [{ path: other?.code ?? code, code: 'counts-already' }];
  }
  return [];
}

/** The fields whose value the service it stays apart from (`apartFrom`) uses right now. */
export function connectionClashes(
  service: ConnectionService,
  values: PlainConnectionValues,
  usedByOther: ReadonlySet<string>,
): readonly ConnectionFieldIssue[] {
  return service.fields
    .filter(({ code }) => usedByOther.has(values[code]!))
    .map(({ code }) => ({ path: code, code: 'used-elsewhere' }));
}

/** The shortest value whose last four characters say nothing useful about the rest. */
const HINT_FROM = 12;

/** What a panel may show of each value: its last four characters, or null. */
export function connectionHints(
  service: ConnectionService,
  values: PlainConnectionValues,
): Readonly<Record<string, string | null>> {
  return Object.fromEntries(
    service.fields.map(({ code, kind }) => {
      const value = values[code] ?? '';
      return [code, kind === 'password' || value.length < HINT_FROM ? null : value.slice(-4)];
    }),
  );
}
