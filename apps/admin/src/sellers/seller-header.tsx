'use client';

import { Badge, LinkButton, Menu, toast, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { PageHeader } from '@mondapac/ui';
import { auditOfSeller } from '../activity-log/audit-link.tsx';
import { callApi } from '../api/client.ts';
import { sellerOrdersHref } from './header-links.ts';
import { recalculatePath } from './health-types.ts';
import { OpenPanelAction } from './open-panel-action.tsx';
import { OwnerResetDialog } from './owner-second-factor-card.tsx';
import { AllowReapplyAction } from './allow-reapply-action.tsx';
import { SellerAccessAction } from './seller-access-card.tsx';

/**
 * The title row of the admin seller page (seller page v2, phase 1): the store name with the access
 * badge, and the buttons at the end of the same row: View store, Orders, Open seller panel, Suspend or Lift
 * suspension, Allow one more application, and the "⋯" menu (reset the owner's two-step sign-in, recalculate health, the
 * Audit log of the seller, copy the seller id). No subtitle. Each button shows only to a role that may use it; the API checks again.
 */
export function SellerHeader({
  sellerId,
  storeName,
  accessLabel,
  accessTone,
  access,
  storeUrl,
  canSeeOrders,
  canOpenPanel,
  canSuspend,
  canAllowReapply,
  canResetOwner,
  canRecalculate,
  auditLog = false,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly storeName: string;
  readonly accessLabel: string;
  readonly accessTone: BadgeTone;
  /** The seller's identity state; Suspend and Lift suspension apply to `approved` and `suspended`. */
  readonly access: string;
  readonly storeUrl: string | null;
  readonly canSeeOrders: boolean;
  /** Login as Seller, view only (SEL-08). */
  readonly canOpenPanel: boolean;
  readonly canSuspend: boolean;
  /** The role may decide, and this rejected seller has no application left. */
  readonly canAllowReapply: boolean;
  readonly canResetOwner: boolean;
  readonly canRecalculate: boolean;
  /** security.audit-log.view: the link to the seller's records in the Audit log. */
  readonly auditLog?: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.header');
  const health = useTranslations('sellers.health');
  const audit = useTranslations('activity-log.link');
  const router = useRouter();
  const [resetting, setResetting] = useState(false);
  const busy = useRef(false);

  async function recalculate() {
    if (busy.current) return;
    busy.current = true;
    const result = await callApi<{ status: 'queued' | 'already-queued' }>(
      'POST',
      recalculatePath(sellerId),
      {},
      csrfToken,
    );
    busy.current = false;
    if (result.ok) {
      toast.success(health(`outcome.${result.body.status}`));
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    toast.error(health('outcome.failed'));
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(sellerId);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy-failed'));
    }
  }

  const items = [
    ...(canResetOwner
      ? [{ id: 'reset-owner', label: t('reset-owner'), onSelect: () => setResetting(true) }]
      : []),
    ...(canRecalculate
      ? [{ id: 'recalculate', label: t('recalculate'), onSelect: () => void recalculate() }]
      : []),
    ...(auditLog
      ? [
          {
            id: 'audit-log',
            label: audit('open'),
            onSelect: () => router.push(auditOfSeller(sellerId)),
          },
        ]
      : []),
    { id: 'copy-id', label: t('copy-id'), onSelect: () => void copyId() },
  ];
  const canAct = canSuspend && (access === 'approved' || access === 'suspended');
  return (
    <div className="flex flex-col gap-2">
      <nav aria-label={t('breadcrumb')} className="text-sm text-fg-muted">
        <ol className="flex flex-wrap items-center gap-x-2">
          <li>
            <a
              href="/sellers"
              className="font-medium text-link hover:underline focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t('breadcrumb-root')}
            </a>
          </li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="min-w-0 break-words">
            <bdi>{storeName}</bdi>
          </li>
        </ol>
      </nav>
      <PageHeader
        title={<bdi>{storeName}</bdi>}
        badges={<Badge tone={accessTone}>{accessLabel}</Badge>}
        actions={
          <>
            {storeUrl === null || access !== 'approved' ? null : (
              <LinkButton variant="secondary" href={storeUrl} target="_blank" rel="noopener">
                {t('view-store')}
              </LinkButton>
            )}
            {canSeeOrders ? (
              <LinkButton variant="secondary" href={sellerOrdersHref(sellerId)}>
                {t('orders')}
              </LinkButton>
            ) : null}
            {canOpenPanel && access === 'approved' ? (
              <OpenPanelAction sellerId={sellerId} storeName={storeName} csrfToken={csrfToken} />
            ) : null}
            {/* Kept together so the "⋯" never falls alone onto a second row on a phone. */}
            <span className="inline-flex items-center gap-2">
              {canAct ? (
                <SellerAccessAction sellerId={sellerId} access={access} csrfToken={csrfToken} />
              ) : null}
              {canAllowReapply && access === 'rejected' ? (
                <AllowReapplyAction sellerId={sellerId} csrfToken={csrfToken} />
              ) : null}
              <Menu label={t('more')} items={items} />
            </span>
          </>
        }
      />
      {canResetOwner ? (
        <OwnerResetDialog
          sellerId={sellerId}
          csrfToken={csrfToken}
          open={resetting}
          onClose={() => setResetting(false)}
        />
      ) : null}
    </div>
  );
}
