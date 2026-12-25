'use client';

import { Banner, Button, LinkButton, PageHeader, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { CustomerGroupsAnswer } from '../customers/groups-types.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { BulkCancelDialog, CancelCouponDialog } from './cancel-coupon.tsx';
import { CouponsList, type CouponDialog } from './coupons-list.tsx';
import { GiveCouponDialog } from './give-coupon-dialog.tsx';
import { NewCoupons } from './new-coupons.tsx';
import { PendingCoupons } from './pending-coupons.tsx';
import { COUPONS_HREF, type CouponCounts, type GiveKind } from './types.ts';

/** What the admin may do here; the API decides on every call. */
export interface CouponGates {
  /** Sees the cost, makes codes and cancels. */
  readonly manager: boolean;
  /** What the admin may give to a customer found by name; empty without the customer list. */
  readonly gives: readonly GiveKind[];
  /** The coupons above a limit that the admin may decide on. */
  readonly approves: readonly GiveKind[];
  readonly customers: boolean;
  readonly orders: boolean;
}

/**
 * The Coupons page: its header with the buttons, the note while the tax ruling is open, the coupons that
 * wait for a second admin and the list with its dialogs.
 */
export function CouponsView({
  title,
  gates,
  customer,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly title: string;
  readonly gates: CouponGates;
  /** The page shows one customer's coupons only. */
  readonly customer: string | null;
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const t = useTranslations('coupons');
  const [dialog, setDialog] = useState<CouponDialog | null>(null);
  const [giving, setGiving] = useState(false);
  const [counts, setCounts] = useState<CouponCounts | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [groupNames, setGroupNames] = useState<ReadonlyMap<string, string> | null>(null);
  const close = useCallback(() => setDialog(null), []);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);

  // Names the group of a group code; without them the list says "One group".
  useEffect(() => {
    if (!gates.customers) return;
    let live = true;
    void callApi<CustomerGroupsAnswer>('GET', 'customers/admin/groups').then((result) => {
      if (live && result.ok) {
        setGroupNames(new Map(result.body.items.map(({ groupId, name }) => [groupId, name])));
      }
    });
    return () => {
      live = false;
    };
  }, [gates.customers]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        actions={
          gates.gives.length === 0 && !gates.manager ? undefined : (
            <>
              {gates.gives.length === 0 ? null : (
                <Button variant="secondary" onClick={() => setGiving(true)}>
                  {t('give.open')}
                </Button>
              )}
              {gates.manager ? <NewCoupons /> : null}
            </>
          )
        }
      />
      {counts?.testModeOnly === true ? <Banner tone="info">{t('test-mode-only')}</Banner> : null}
      {customer === null ? null : (
        <Banner tone="info">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{t('one-customer')}</span>
            <LinkButton variant="secondary" href={COUPONS_HREF}>
              {t('all-coupons')}
            </LinkButton>
          </div>
        </Banner>
      )}
      {gates.approves.map((kind) => (
        <PendingCoupons
          key={kind}
          kind={kind}
          csrfToken={csrfToken}
          zone={zone}
          canOpenCustomers={gates.customers}
          canOpenOrders={gates.orders}
          refreshKey={refresh}
          onDecided={reload}
        />
      ))}
      <CouponsList
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        zone={zone}
        csrfToken={csrfToken}
        manager={gates.manager}
        canOpenCustomers={gates.customers}
        customer={customer}
        groupNames={groupNames}
        onOpen={setDialog}
        onCounts={setCounts}
        refreshKey={refresh}
        dialogs={
          dialog === null ? null : dialog.kind === 'cancel' ? (
            <CancelCouponDialog
              coupon={dialog.coupon}
              csrfToken={csrfToken}
              onClose={(stale) => {
                close();
                if (stale) reload();
              }}
              onDone={() => {
                close();
                toast.success(t('cancel.done', { name: dialog.coupon.name }));
                reload();
              }}
            />
          ) : (
            <BulkCancelDialog
              coupons={dialog.coupons}
              leftOut={dialog.leftOut}
              elsewhere={dialog.elsewhere}
              csrfToken={csrfToken}
              onClose={close}
              onFinished={reload}
            />
          )
        }
      />
      {giving ? (
        <GiveCouponDialog
          kinds={gates.gives}
          customer={null}
          csrfToken={csrfToken}
          onClose={() => setGiving(false)}
          onDone={() => {
            setGiving(false);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
