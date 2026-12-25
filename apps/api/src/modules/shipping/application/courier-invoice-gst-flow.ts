import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { SHIPPING_COURIER_INVOICE_GST_STEP_UP } from '../contracts/step-up';
import { CourierInvoiceGstEntered } from '../domain/audit';
import { gstFitsLines, type CourierInvoice } from '../domain/courier-invoice';
import type { FieldIssue } from '../domain/courier-invoice-file';
import { parseSignedMinor } from './courier-invoice-create-flow';
import {
  adminOf,
  invalid,
  lockedInvoice,
  reasonOf,
  save,
  spendStepUp,
  stateOf,
  versionOf,
  WRITE_TIMEOUT_MS,
  type CourierInvoiceState,
  type VoidInvoiceFailure,
} from './courier-invoice-decision-flow';
import type { CourierInvoiceDependencies } from './shipping-dependencies';

export interface EnterInvoiceGstInput {
  readonly invoiceId: unknown;
  readonly version?: unknown;
  /** The GST of the whole invoice: a string of minor units, `-` in front for a credit note. */
  readonly gstMinor?: unknown;
  readonly reason?: unknown;
}

export type EnterInvoiceGstFailure =
  | VoidInvoiceFailure
  /** Every line states its GST, or the invoice has none: there is nothing to enter. */
  | { readonly code: 'shipping.courier-invoice-gst-known' };

/** What the caller's fresh code opens: the GST of this invoice as it is now, nothing else. */
export const invoiceGstSubject = (invoice: Pick<CourierInvoice, 'id' | 'version'>): string =>
  `${invoice.id}:${String(invoice.version)}`;

/**
 * `shipping.enter-courier-invoice-gst`: the GST total an admin read on the paper invoice, with a
 * reason, for a file that did not state it. It stands beside the lines: they stay unknown, and
 * nothing is worked out or split. It may be corrected the same way. A confirmed invoice asks for a
 * fresh two-step code bound to its version; an open one is covered by the code of its Confirm.
 */
export async function enterCourierInvoiceGst(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  input: EnterInvoiceGstInput,
): Promise<Result<CourierInvoiceState, EnterInvoiceGstFailure>> {
  const { market } = context;
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const version = versionOf(input.version);
  const gstMinor = parseSignedMinor(input.gstMinor);
  const reason = reasonOf(input.reason);
  if (version === null || gstMinor === null || !reason.ok) {
    const issues: FieldIssue[] = [];
    if (version === null) issues.push({ path: 'version', code: 'format' });
    if (gstMinor === null) issues.push({ path: 'gstMinor', code: 'format' });
    if (!reason.ok) issues.push(reason.error);
    return invalid(...issues);
  }

  return deps.unitOfWork.run<CourierInvoiceState, EnterInvoiceGstFailure>(
    market,
    async () => {
      const found = await lockedInvoice(deps, market, input.invoiceId);
      if (!found.ok) return found;
      const invoice = found.value;
      if (invoice.status === 'voided') return err({ code: 'shipping.courier-invoice-voided' });
      if (invoice.version !== version) return err({ code: 'shipping.courier-invoice-conflict' });
      const lines = await deps.invoiceLists.lineGst(market, invoice.id);
      if (lines.unknownCount === 0) return err({ code: 'shipping.courier-invoice-gst-known' });
      if (!gstFitsLines(gstMinor, lines)) {
        return invalid({ path: 'gstMinor', code: 'range' });
      }
      let proof: ConsumedStepUp | null = null;
      if (invoice.status === 'confirmed') {
        const subject = invoiceGstSubject(invoice);
        const spent = await spendStepUp(
          deps,
          context,
          SHIPPING_COURIER_INVOICE_GST_STEP_UP,
          subject,
        );
        if (!spent.ok) return spent;
        proof = spent.value;
      }

      const now = deps.clock.now();
      const after = await save(deps, market, invoice, {
        enteredGst: { minor: gstMinor, at: now, by: admin, reason: reason.value },
        updatedAt: now,
        updatedBy: admin,
      });
      const before = invoice.enteredGst;
      await deps.audit.record(
        context,
        CourierInvoiceGstEntered.entry(invoice.id, {
          before: {
            gstMinor: before === null ? null : Number(before.minor),
            version: invoice.version,
          },
          after: {
            gstMinor: Number(gstMinor),
            version: after.version,
            status: invoice.status,
            reasonGiven: true,
            stepUpSessionId: proof?.sessionId ?? null,
            stepUpVerifiedAt: proof?.verifiedAt ?? null,
          },
        }),
      );
      return ok(stateOf(after));
    },
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
}
