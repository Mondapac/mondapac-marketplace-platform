import type { MarketContext } from '@mondapac/shared-kernel';
import type { CourierInvoiceLayout } from '../../domain/courier-invoice';
import type { FleetCode } from '../../domain/fleet';

/**
 * How an admin mapped the columns of a fleet's invoice files (`shipping.courier_invoice_layouts`).
 * Every method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface CourierInvoiceLayoutRepository {
  /**
   * The remembered layouts of a fleet, the newest first (at most {@link MAX_FLEET_LAYOUTS}). A stored
   * mapping that no longer reads as one is left out: the admin maps that file again.
   */
  ofFleet(market: MarketContext, fleet: FleetCode): Promise<readonly CourierInvoiceLayout[]>;

  /** Remembers a layout; the same header row of the same fleet is written over. */
  save(market: MarketContext, layout: CourierInvoiceLayout): Promise<void>;
}

export const MAX_FLEET_LAYOUTS = 20;

export const COURIER_INVOICE_LAYOUT_REPOSITORY = Symbol('COURIER_INVOICE_LAYOUT_REPOSITORY');

/** The XLSX reader of a fleet's invoice file (`ImportFileParser`); CSV is read in the domain. */
export const COURIER_INVOICE_FILE_PARSER = Symbol('COURIER_INVOICE_FILE_PARSER');
