import type { FleetCode } from './types.ts';

// Which couriers take new orders (apps/api settings module, Connections PR 6b). It belongs to the
// people who may see and change the keys of the couriers, not to everyone who sees the fleets.

export const COURIERS_PATH = 'settings/admin/couriers';
export const COURIERS_VIEW_PERMISSION = 'settings.connections.view';
/** Protected: every change asks for a fresh two-step code. */
export const COURIERS_MANAGE_PERMISSION = 'settings.connections.manage';

/** The courier's code on the Connections page, by its fleet. */
const COURIERS: Readonly<Partial<Record<FleetCode, string>>> = {
  mondapac_drive: 'mondapac-drive',
  uber_direct: 'uber-direct',
  zoom2u: 'zoom2u',
  doordash_drive: 'doordash-drive',
  auspost: 'auspost',
};

export interface CourierSwitch {
  readonly fleet: FleetCode;
  /** Its page under Settings › Connections, where its keys are. */
  readonly connectionHref: string;
  /** The setting, sent back with the version read. */
  readonly code: string;
  readonly on: boolean;
  readonly version: number;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly reviewed: boolean;
}

interface Row {
  readonly code?: unknown;
  readonly value?: unknown;
  readonly version?: unknown;
  readonly review?: { readonly reviewed?: unknown };
}

/** The couriers of the GET route, in the order of the fleets; null for an answer that is not one. */
export function courierSwitchesOf(body: unknown): readonly CourierSwitch[] | null {
  const rows = (body as { settings?: unknown } | null)?.settings;
  if (!Array.isArray(rows)) return null;
  return (Object.entries(COURIERS) as [FleetCode, string][]).flatMap(([fleet, courier]) => {
    const code = `courier-${courier}`;
    const row = (rows as (Row | null)[]).find((candidate) => candidate?.code === code);
    if (typeof row?.version !== 'number') return [];
    return [
      {
        ...{ fleet, code, connectionHref: `/settings/connections/${courier}` },
        ...{ on: row.value === 'on', version: row.version },
        reviewed: row.review?.reviewed === true,
      },
    ];
  });
}
