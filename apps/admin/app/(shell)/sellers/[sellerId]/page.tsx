import { EmptyState, LoadError, PageHeader, Tabs } from '@mondapac/ui';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import {
  CHECK_PERMISSION,
  DECIDE_PERMISSION,
  OPEN_PANEL_PERMISSION,
  OWNER_RESET_PERMISSION,
  SUSPEND_PERMISSION,
  REVIEW_PERMISSION,
  SETTINGS_EDIT_PERMISSION,
  type ReviewRead,
} from '../../../../src/sellers/review-types.ts';
import { OverviewTab } from '../../../../src/sellers/overview/overview-tab.tsx';
import { loadOverview } from '../../../../src/sellers/overview/overview-load.ts';
import {
  HEALTH_RECALCULATE_PERMISSION,
  SELLER_VIEW_PERMISSION,
} from '../../../../src/sellers/health-types.ts';
import { AiAccessCard } from '../../../../src/sellers/ai-access-card.tsx';
import {
  aiAccessOf,
  aiAccessPath,
  type AiAccessRead,
} from '../../../../src/sellers/ai-access-types.ts';
import { BlogAccessCard } from '../../../../src/sellers/blog-access-card.tsx';
import { PhotoStudioCard } from '../../../../src/sellers/photo-studio-card.tsx';
import {
  SELLER_PHOTO_STUDIO_PERMISSION,
  sellerPhotoStudioOf,
  sellerPhotoStudioPath,
  type SellerPhotoStudio,
} from '../../../../src/sellers/photo-studio-types.ts';
import { StoreHoursCard } from '../../../../src/sellers/store-hours-card.tsx';
import {
  storeHoursOf,
  storeHoursPath,
  type SellerStoreHours,
} from '../../../../src/sellers/store-hours-types.ts';
import {
  BLOG_ACCESS_PERMISSION,
  blogAccessOf,
  blogAccessPath,
  type BlogAccessRead,
} from '../../../../src/sellers/blog-access-types.ts';
import { OfferReviewCard } from '../../../../src/sellers/offer-review-card.tsx';
import {
  FLAG_PERMISSIONS,
  STANDING_VIEW_PERMISSIONS,
  flagsOf,
  flagsPath,
  standingOf,
  standingPath,
  type Flags,
  type Standing,
} from '../../../../src/offer-review/standing.ts';
import { CategoryProposalsCard } from '../../../../src/sellers/category-proposals-card.tsx';
import { DECIDE_PERMISSION as PROPOSAL_DECIDE_PERMISSION } from '../../../../src/categories/proposals/types.ts';
import { BackToSellers, ReviewView } from '../../../../src/sellers/review-view.tsx';
import { ACCESS, ACCESS_TONE } from '../../../../src/sellers/access-tone.ts';
import { storeUrlOf } from '../../../../src/sellers/header-links.ts';
import { SELLER_TABS, resolveTab, tabVisible } from '../../../../src/sellers/seller-tabs.ts';
import { SaveGroup } from '../../../../src/sellers/save-group.tsx';
import { OwnerTab } from '../../../../src/sellers/owner-tab.tsx';
import {
  OWNER_INVITE_PERMISSION,
  ownerPath,
  type SellerOwnerRead,
} from '../../../../src/sellers/owner-types.ts';
import { RegisterNameCard } from '../../../../src/sellers/register-name-card.tsx';
import { RegisterNowCard } from '../../../../src/sellers/register-now-card.tsx';
import {
  registerCheckPath,
  type RegisterCheckRead,
} from '../../../../src/sellers/register-check-types.ts';
import { canSeeAuditLog } from '../../../../src/activity-log/audit-link.tsx';
import { SellerHeader } from '../../../../src/sellers/seller-header.tsx';
import { known } from '../../../../src/sellers/format.ts';
import { VIEW_PERMISSION as ORDERS_VIEW_PERMISSION } from '../../../../src/orders/types.ts';
import { ProgressView } from '../../../../src/sellers/progress-view.tsx';
import {
  progressPath,
  REMINDER_PERMISSION,
  type SellerProgress,
} from '../../../../src/sellers/progress-types.ts';
import { LIST_PERMISSION } from '../../../../src/sellers/types.ts';
import { CommissionRateCard } from '../../../../src/commission/rate-card.tsx';
import { LedgerCard } from '../../../../src/commission/ledger-card.tsx';
import {
  RATE_EDIT_PERMISSION,
  SETTLEMENT_VIEW_PERMISSION,
  type CommissionRate,
  type Ledger,
} from '../../../../src/commission/types.ts';
import { PayoutHoldsCard } from '../../../../src/payouts/holds-card.tsx';
import { ActivityList } from '../../../../src/sellers/activity/activity-list.tsx';
import { PayoutTermsCard } from '../../../../src/payouts/terms-card.tsx';
import {
  HOLD_PLACE_PERMISSION,
  HOLD_VIEW_PERMISSION,
  TERMS_EDIT_PERMISSION,
  TERMS_VIEW_PERMISSION,
  type PayoutTerms,
} from '../../../../src/payouts/seller-types.ts';
import { VIEW_PERMISSION as HELD_MONEY_PERMISSION } from '../../../../src/held-money/held-money-types.ts';
import { PayoutAccountCaseCard } from '../../../../src/sellers/payout-account-case-card.tsx';
import {
  payoutAccountCasePath,
  type PayoutAccountCase,
} from '../../../../src/sellers/payout-account-case-types.ts';
import { SellerTermsCard } from '../../../../src/sellers/seller-terms-card.tsx';
import {
  SELLER_TERMS_VIEW_PERMISSION,
  sellerTermsPath,
  type SellerTermsState,
} from '../../../../src/sellers/seller-terms-types.ts';
import { TaxRegistrationCard } from '../../../../src/sellers/tax-registration-card.tsx';
import {
  TAX_MANAGE_PERMISSION,
  TAX_VIEW_PERMISSION,
  taxRegistrationOf,
  taxRegistrationPath,
  type TaxRegistration,
} from '../../../../src/sellers/tax-registration-types.ts';
import { CulturesCard } from '../../../../src/sellers/cultures-card.tsx';
import { culturesPath, type SellerCultures } from '../../../../src/sellers/cultures-types.ts';
import { SellerActivitiesCard } from '../../../../src/sellers/seller-activities-card.tsx';
import { ExtraCategoriesCard } from '../../../../src/sellers/extra-categories-card.tsx';
import {
  EXTRA_CATEGORIES_EDIT_PERMISSION,
  EXTRA_CATEGORIES_READ_PERMISSION,
  extraCategoriesPath,
  extraCategoryOptions,
  type ExtraCategoryList,
  type ExtraCategoryOption,
} from '../../../../src/sellers/extra-categories-types.ts';
import { SellerEditForm } from '../../../../src/sellers/seller-edit-form.tsx';
import {
  ACTIVITIES_MANAGE_PERMISSION,
  ACTIVITIES_VIEW_PERMISSION,
  CATALOG_ACTIVITY_READ_PERMISSION,
  sellerActivitiesPath,
  type ActivityOption,
  type SellerActivities,
} from '../../../../src/sellers/activities-types.ts';
import { MembershipCard } from '../../../../src/memberships/seller-card.tsx';
import {
  MEMBERSHIPS_MANAGE_PERMISSION,
  MEMBERSHIPS_VIEW_PERMISSION,
  PLANS_PATH,
  sellerMembershipPath,
  type AssistantLimits,
  type Plans,
  type SellerMembership,
} from '../../../../src/memberships/types.ts';
import { RefundLimitCard } from '../../../../src/refund-limits/seller-card.tsx';
import {
  REFUND_LIMITS_MANAGE_PERMISSION,
  REFUND_LIMITS_VIEW_PERMISSION,
  sellerReadPath,
  type RefundLimits,
} from '../../../../src/refund-limits/types.ts';
import { localZone } from '../../../../src/shared/format.ts';
import { SellerMethodsCard } from '../../../../src/delivery-settings/seller-methods-card.tsx';
import {
  DELIVERY_MANAGE_PERMISSION,
  DELIVERY_VIEW_PERMISSION,
  sellerMethodsPath,
  type SellerMethods,
} from '../../../../src/delivery-settings/types.ts';
/** The seller's culture requests, or null when the role cannot see them or they cannot be read. */
async function loadCultures(sellerId: string, canView: boolean): Promise<SellerCultures | null> {
  if (!canView) return null;
  const read = await serverGet<SellerCultures>(culturesPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/** The delivery methods the seller supports, or null when the role cannot see them or they cannot be read. */
/** The GST card's answer; null when it cannot be read, which the card then says. */
async function loadTaxRegistration(sellerId: string): Promise<TaxRegistration | null> {
  const read = await serverGet<unknown>(taxRegistrationPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? taxRegistrationOf(read.body) : null;
}

/** Whether new Seller terms wait for the seller; null when it cannot be read, which the card says. */
async function loadSellerTerms(sellerId: string): Promise<SellerTermsState | null> {
  const read = await serverGet<SellerTermsState>(sellerTermsPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/** What follows from a missing payout account; null when it cannot be read, which the card says. */
async function loadPayoutAccountCase(sellerId: string): Promise<PayoutAccountCase | null> {
  const read = await serverGet<PayoutAccountCase>(payoutAccountCasePath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

async function loadMethods(sellerId: string, canView: boolean): Promise<SellerMethods | null> {
  if (!canView) return null;
  const read = await serverGet<SellerMethods>(sellerMethodsPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/** The caps on the seller's refunds, or null when the role cannot see them or they cannot be read. */
async function loadRefundLimits(sellerId: string, canView: boolean): Promise<RefundLimits | null> {
  if (!canView) return null;
  const read = await serverGet<RefundLimits>(sellerReadPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/**
 * The seller's membership and the assistant limits of the Market (from the plans), or null when the
 * role cannot see them or either cannot be read.
 */
async function loadMembership(
  sellerId: string,
  canView: boolean,
): Promise<{
  membership: SellerMembership;
  limits: AssistantLimits;
  photoStudioLimits: Plans['photoStudioLimits'];
} | null> {
  if (!canView) return null;
  const [membership, plans] = await Promise.all([
    serverGet<SellerMembership>(sellerMembershipPath(sellerId)),
    serverGet<Plans>(PLANS_PATH),
  ]);
  if (membership.kind === 'signed-out' || plans.kind === 'signed-out') redirect('/session-ended');
  return membership.kind === 'ok' && plans.kind === 'ok'
    ? {
        membership: membership.body,
        limits: plans.body.assistantLimits,
        photoStudioLimits: plans.body.photoStudioLimits,
      }
    : null;
}

/** The seller's Offer review flags, or null when the role cannot see them or they cannot be read. */
async function loadReviewFlags(sellerId: string, canView: boolean): Promise<Flags | null> {
  if (!canView) return null;
  const read = await serverGet<unknown>(flagsPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? flagsOf(read.body) : null;
}

/** The seller's Offer review standing, or null when the role cannot see it or it cannot be read. */
async function loadStanding(sellerId: string, canView: boolean): Promise<Standing | null> {
  if (!canView) return null;
  const read = await serverGet<unknown>(standingPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? standingOf(read.body) : null;
}

/** The seller's AI switch, or null when it cannot be read (the card then shows no switch). */
async function loadAiAccess(sellerId: string, canView: boolean): Promise<AiAccessRead | null> {
  if (!canView) return null;
  const read = await serverGet<unknown>(aiAccessPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? aiAccessOf(read.body) : null;
}

/** The seller's photo studio numbers, or null when the role cannot see them or they cannot be read. */
async function loadPhotoStudio(
  sellerId: string,
  canView: boolean,
): Promise<SellerPhotoStudio | null> {
  if (!canView) return null;
  const read = await serverGet<unknown>(sellerPhotoStudioPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? sellerPhotoStudioOf(read.body) : null;
}

/** The seller's blog switch, or null when it cannot be read (the card then shows no switch). */
async function loadBlogAccess(sellerId: string, canView: boolean): Promise<BlogAccessRead | null> {
  if (!canView) return null;
  const read = await serverGet<unknown>(blogAccessPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? blogAccessOf(read.body) : null;
}

/**
 * The store's opening hours, status and pauses. `none`: the role cannot see them, or the seller has no
 * approved file and so no store yet. `hours` null: they could not be read, and the card says so.
 */
async function loadStoreHours(
  sellerId: string,
  canView: boolean,
): Promise<'none' | { readonly hours: SellerStoreHours | null }> {
  if (!canView) return 'none';
  const read = await serverGet<unknown>(storeHoursPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'not-found' || read.kind === 'forbidden') return 'none';
  return { hours: read.kind === 'ok' ? storeHoursOf(read.body) : null };
}

/** The seller's payout terms, or null when the role cannot see them or they cannot be read. */
async function loadTerms(sellerId: string, canView: boolean): Promise<PayoutTerms | null> {
  if (!canView) return null;
  const read = await serverGet<PayoutTerms>(
    `commission-payouts/admin/sellers/${sellerId}/payout-terms`,
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/** The activities the seller carries, or null when the role cannot see them or they cannot be read. */
async function loadActivities(
  sellerId: string,
  permissionKeys: readonly string[],
): Promise<{ readonly seller: SellerActivities; readonly options: ActivityOption[] } | null> {
  if (!permissionKeys.includes(ACTIVITIES_VIEW_PERMISSION)) return null;
  const read = await serverGet<SellerActivities>(sellerActivitiesPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') return null;
  // The names come from the catalog list; a role without its key still sees the set, unnamed.
  let options: ActivityOption[] = [];
  if (permissionKeys.includes(CATALOG_ACTIVITY_READ_PERMISSION)) {
    const list = await serverGet<{
      items: { id: string; status: string; names: Record<string, string>; code: string }[];
      locales: { default: string };
    }>('catalog/admin/business-activities?limit=100');
    if (list.kind === 'ok') {
      options = list.body.items.map((a) => ({
        id: a.id,
        name: a.names[list.body.locales.default] ?? a.code,
        active: a.status === 'active',
      }));
    }
  }
  return { seller: read.body, options };
}

/**
 * The seller's extra categories and the level 1-2 categories that may be opened, or null when the
 * role cannot see them or the list cannot be read. A tree that cannot be read leaves no choices.
 */
async function loadExtraCategories(
  sellerId: string,
  permissionKeys: readonly string[],
): Promise<{
  readonly list: ExtraCategoryList;
  readonly options: ExtraCategoryOption[];
} | null> {
  if (!permissionKeys.includes(EXTRA_CATEGORIES_READ_PERMISSION)) return null;
  const [read, tree] = await Promise.all([
    serverGet<ExtraCategoryList>(extraCategoriesPath(sellerId)),
    serverGet<{
      branches: { id: string; parentId: string | null; depth: number; name: string }[];
    }>('catalog/admin/business-activities/category-tree'),
  ]);
  if (read.kind === 'signed-out' || tree.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') return null;
  return {
    list: read.body,
    options: tree.kind === 'ok' ? extraCategoryOptions(tree.body.branches) : [],
  };
}

type CommissionRead =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly rate: CommissionRate; readonly ledger: Ledger };

/** The seller's commission rate and first ledger page; hidden for a role without the view key. */
async function loadCommission(sellerId: string, canView: boolean): Promise<CommissionRead> {
  if (!canView) return { kind: 'hidden' };
  const base = `commission-payouts/admin/sellers/${sellerId}`;
  // One row only: the page needs the Market currency and the totals (they cover every row); the
  // ledger list reads its own rows.
  const [rate, ledger] = await Promise.all([
    serverGet<CommissionRate>(`${base}/commission-rate`),
    serverGet<Ledger>(`${base}/ledger?limit=1`),
  ]);
  if (rate.kind === 'signed-out' || ledger.kind === 'signed-out') redirect('/session-ended');
  if (rate.kind === 'forbidden' || ledger.kind === 'forbidden') return { kind: 'hidden' };
  if (rate.kind !== 'ok' || ledger.kind !== 'ok') return { kind: 'unavailable' };
  return { kind: 'ok', rate: rate.body, ledger: ledger.body };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('sellers.review.title') };
}

export default async function SellerReviewPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly sellerId: string }>;
  readonly searchParams?: Promise<{
    readonly tab?: string | string[];
    readonly reveal?: string | string[];
  }>;
}) {
  const { sellerId } = await params;
  if (!UUID.test(sellerId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('sellers.review.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="sellers" title={title}>
      {body}
    </AdminShell>
  );
  // A page with nothing to show is a page-size empty state: its title is the h1 and the way
  // back to the list is its action. A load failure keeps the retry of LoadError.
  const message = (key: 'no-access' | 'not-found' | 'no-revision' | 'unavailable') =>
    shell(
      key === 'unavailable' ? (
        <div className="flex flex-col gap-4">
          <div>
            <BackToSellers label={t('sellers.review.back')} />
          </div>
          <PageHeader title={t('sellers.review.unavailable.title')} />
          <LoadError
            className="flex flex-col items-start gap-3"
            message={t('sellers.review.unavailable.body')}
            retryLabel={t('load.retry')}
          />
        </div>
      ) : (
        <EmptyState
          size="page"
          icon={key === 'no-access' ? 'lock' : 'store'}
          title={t(`sellers.review.${key}.title`)}
          body={t(`sellers.review.${key}.body`)}
          action={<BackToSellers label={t('sellers.review.back')} />}
        />
      ),
    );
  // The API audits every read of business details, so a page without the permission makes no call.
  if (!gate.session.permissionKeys.includes(REVIEW_PERMISSION)) return message('no-access');
  // Business details are masked by the API unless this visit asks to see them: one explicit,
  // audited request, only on the Business details tab, never kept for the next visit.
  const query = await searchParams;
  const reveal = query?.reveal === '1' && query.tab === 'business';
  // The owner's address, likewise: only on the Owner & security tab, on an explicit request.
  const revealOwner = query?.reveal === '1' && query.tab === 'owner';
  const result = await serverGet<ReviewRead>(
    `sellers/admin/${sellerId}/review${reveal ? '?reveal=true' : ''}`,
  );
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'ok') {
    const { permissionKeys, csrfToken } = gate.session;
    const groupText = (kind: 'now' | 'save' | 'own') => ({
      title: t(`sellers.groups.${kind}.title`),
      hint: t(`sellers.groups.${kind}.hint`),
    });
    const tab = resolveTab(query?.tab, permissionKeys, result.body.access);
    const decide = {
      canDecide: permissionKeys.includes(DECIDE_PERMISSION),
      canCheck: permissionKeys.includes(CHECK_PERMISSION),
      csrfToken,
    };
    // One read of where the seller stands (masked owner, area, joined date, the shop's slug for
    // "View store") serves the header and the Overview.
    const progress = await loadProgress(sellerId, permissionKeys);
    const slug = progress?.slug ?? null;
    const access = known(result.body.access, ACCESS);
    const header = (
      <SellerHeader
        sellerId={sellerId}
        storeName={result.body.current.content.storeName}
        accessLabel={t(
          // Still pending for `identity`; what the reviewer sees is that the seller is to act.
          access === 'pending' && result.body.current.status === 'changes-requested'
            ? 'sellers.review.revision-status.changes-requested'
            : `sellers.review.access.${access}`,
        )}
        accessTone={ACCESS_TONE[access] ?? 'neutral'}
        access={result.body.access}
        storeUrl={storeUrlOf(panelConfig().storefrontOrigin ?? null, slug)}
        canSeeOrders={permissionKeys.includes(ORDERS_VIEW_PERMISSION)}
        canOpenPanel={permissionKeys.includes(OPEN_PANEL_PERMISSION)}
        canSuspend={permissionKeys.includes(SUSPEND_PERMISSION)}
        canAllowReapply={
          permissionKeys.includes(DECIDE_PERMISSION) && progress?.mayApplyAgain === false
        }
        canResetOwner={permissionKeys.includes(OWNER_RESET_PERMISSION)}
        auditLog={canSeeAuditLog(permissionKeys)}
        canRecalculate={permissionKeys.includes(HEALTH_RECALCULATE_PERMISSION)}
        csrfToken={csrfToken}
      />
    );
    // Tabs are links (one page address each), so the unsaved-changes guard covers a tab switch.
    const tabs = (
      <Tabs
        label={t('sellers.tabs.label')}
        activeId={tab}
        items={SELLER_TABS.filter((id) => tabVisible(id, permissionKeys)).map((id) => ({
          id,
          label: t(`sellers.tabs.${id}`),
          href: `/sellers/${sellerId}?tab=${id}`,
        }))}
      />
    );
    // Each tab reads only its own data.
    let panel: React.ReactNode;
    if (tab === 'overview') {
      const overview = await loadOverview(sellerId, permissionKeys);
      panel = (
        <>
          <OverviewTab
            sellerId={sellerId}
            access={result.body.access}
            progress={progress}
            data={overview}
            keys={permissionKeys}
            storeUrl={storeUrlOf(panelConfig().storefrontOrigin ?? null, slug)}
          />
        </>
      );
    } else if (tab === 'business') {
      // Cultures follow approval: a pending or rejected application has none to decide yet.
      const showCultures = result.body.access !== 'pending' && result.body.access !== 'rejected';
      const cultures = showCultures ? await loadCultures(sellerId, true) : null;
      const showTax = permissionKeys.includes(TAX_VIEW_PERMISSION);
      // Only an approved seller is ever asked to accept new Seller terms or to set up its payout account.
      const showTerms = showCultures && permissionKeys.includes(SELLER_TERMS_VIEW_PERMISSION);
      const [tax, terms, payoutAccountCase] = await Promise.all([
        showTax ? loadTaxRegistration(sellerId) : null,
        showTerms ? loadSellerTerms(sellerId) : null,
        showTerms ? loadPayoutAccountCase(sellerId) : null,
      ]);
      // Not approved and nothing waiting (withdrawn, rejected): the saved number can differ from
      // the one of the application shown, so its register state has a card of its own.
      const registerCheck = await loadRegisterCheck(sellerId, permissionKeys);
      const registerNow =
        showCultures || result.body.current.status === 'pending' ? null : askable(registerCheck);
      panel = (
        <div className="flex flex-col gap-6">
          <ReviewView
            review={result.body}
            zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
            decide={decide}
            canSettleTax={showTax && permissionKeys.includes(TAX_MANAGE_PERMISSION)}
            header={null}
            reveal={{
              showHref: `/sellers/${sellerId}?tab=business&reveal=1`,
              hideHref: `/sellers/${sellerId}?tab=business`,
            }}
          />
          {registerNow === null ? null : (
            <RegisterNowCard
              sellerId={sellerId}
              check={registerNow}
              csrfToken={csrfToken}
              zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
            />
          )}
          {registerCheck?.registerNameStored === true &&
          permissionKeys.includes(DECIDE_PERMISSION) ? (
            <RegisterNameCard
              sellerId={sellerId}
              csrfToken={csrfToken}
              waiting={result.body.current.status === 'pending'}
              name={
                result.body.current.businessNameFromRegister === true
                  ? result.body.current.content.businessName
                  : null
              }
            />
          ) : null}
          {showTax ? (
            <TaxRegistrationCard
              sellerId={sellerId}
              view={tax}
              canManage={permissionKeys.includes(TAX_MANAGE_PERMISSION)}
              csrfToken={csrfToken}
            />
          ) : null}
          {showTerms ? <SellerTermsCard view={terms} now={Date.now()} /> : null}
          {showTerms ? (
            <PayoutAccountCaseCard
              sellerId={sellerId}
              view={payoutAccountCase}
              canSeeHeldMoney={permissionKeys.includes(HELD_MONEY_PERMISSION)}
            />
          ) : null}
          {showCultures ? (
            <CulturesCard
              sellerId={sellerId}
              cultures={cultures?.cultures ?? null}
              canDecide={permissionKeys.includes(REVIEW_PERMISSION)}
              csrfToken={csrfToken}
            />
          ) : null}
        </div>
      );
    } else if (tab === 'selling') {
      const [
        methods,
        activities,
        refundLimits,
        reviewFlags,
        reviewStanding,
        extraCategories,
        storeHours,
      ] = await Promise.all([
        loadMethods(sellerId, permissionKeys.includes(DELIVERY_VIEW_PERMISSION)),
        loadActivities(sellerId, permissionKeys),
        loadRefundLimits(sellerId, permissionKeys.includes(REFUND_LIMITS_VIEW_PERMISSION)),
        loadReviewFlags(sellerId, permissionKeys.includes(SELLER_VIEW_PERMISSION)),
        loadStanding(
          sellerId,
          STANDING_VIEW_PERMISSIONS.every((key) => permissionKeys.includes(key)),
        ),
        loadExtraCategories(sellerId, permissionKeys),
        loadStoreHours(sellerId, permissionKeys.includes(SELLER_VIEW_PERMISSION)),
      ]);
      const zone = localZone(gate.session.timezone, gate.session.marketTimezone);
      panel = (
        <>
          {storeHours === 'none' ? null : <StoreHoursCard hours={storeHours.hours} />}
          <SaveGroup kind="now" {...groupText('now')}>
            {reviewFlags === null && reviewStanding === null ? null : (
              <OfferReviewCard
                sellerId={sellerId}
                csrfToken={csrfToken}
                standing={reviewStanding}
                initial={reviewFlags}
                can={{
                  trusted: permissionKeys.includes(FLAG_PERMISSIONS.trusted),
                  'full-review': permissionKeys.includes(FLAG_PERMISSIONS['full-review']),
                  stop: permissionKeys.includes(FLAG_PERMISSIONS.stop),
                }}
                zone={zone}
              />
            )}
            {extraCategories === null ? null : (
              <ExtraCategoriesCard
                sellerId={sellerId}
                initial={extraCategories.list}
                options={extraCategories.options}
                canEdit={permissionKeys.includes(EXTRA_CATEGORIES_EDIT_PERMISSION)}
                csrfToken={csrfToken}
              />
            )}
            {permissionKeys.includes(SETTINGS_EDIT_PERMISSION) ? (
              <CategoryProposalsCard
                sellerId={sellerId}
                csrfToken={csrfToken}
                canSeeQueue={permissionKeys.includes(PROPOSAL_DECIDE_PERMISSION)}
              />
            ) : null}
            {refundLimits === null ? null : (
              <RefundLimitCard
                sellerId={sellerId}
                initial={refundLimits}
                canManage={permissionKeys.includes(REFUND_LIMITS_MANAGE_PERMISSION)}
                csrfToken={csrfToken}
                zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
              />
            )}
          </SaveGroup>
          {/* One save bar for the editable parts; each saves through its own API, in turn. */}
          <SaveGroup kind="save" {...groupText('save')}>
            <SellerEditForm
              order={['activities', 'delivery-methods']}
              page={t('sellers.review.title')}
            >
              {activities === null ? null : (
                <SellerActivitiesCard
                  sellerId={sellerId}
                  initial={activities.seller}
                  activities={activities.options}
                  canEdit={
                    permissionKeys.includes(ACTIVITIES_MANAGE_PERMISSION) &&
                    activities.options.length > 0
                  }
                  editNote={
                    permissionKeys.includes(ACTIVITIES_MANAGE_PERMISSION) &&
                    activities.options.length === 0
                  }
                  csrfToken={csrfToken}
                />
              )}
              {methods === null ? null : (
                <SellerMethodsCard
                  initial={methods}
                  canManage={permissionKeys.includes(DELIVERY_MANAGE_PERMISSION)}
                  csrfToken={csrfToken}
                />
              )}
            </SellerEditForm>
          </SaveGroup>
        </>
      );
    } else if (tab === 'owner') {
      const read = await serverGet<SellerOwnerRead>(ownerPath(sellerId, revealOwner));
      if (read.kind === 'signed-out') redirect('/session-ended');
      panel = (
        <OwnerTab
          sellerId={sellerId}
          read={read.kind === 'ok' ? read.body : null}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          csrfToken={csrfToken}
          canResetOwner={permissionKeys.includes(OWNER_RESET_PERMISSION)}
          canInvite={permissionKeys.includes(OWNER_INVITE_PERMISSION)}
          reveal={{
            showHref: `/sellers/${sellerId}?tab=owner&reveal=1`,
            hideHref: `/sellers/${sellerId}?tab=owner`,
          }}
        />
      );
    } else if (tab === 'plan') {
      const canViewPhotoStudio = permissionKeys.includes(SELLER_PHOTO_STUDIO_PERMISSION);
      const [aiAccess, blogAccess, membership, photoStudio] = await Promise.all([
        loadAiAccess(sellerId, permissionKeys.includes(SELLER_VIEW_PERMISSION)),
        loadBlogAccess(sellerId, permissionKeys.includes(SELLER_VIEW_PERMISSION)),
        loadMembership(sellerId, permissionKeys.includes(MEMBERSHIPS_VIEW_PERMISSION)),
        loadPhotoStudio(sellerId, canViewPhotoStudio),
      ]);
      panel = (
        <SaveGroup kind="now" {...groupText('now')}>
          {membership === null ? null : (
            <MembershipCard
              sellerId={sellerId}
              initial={membership.membership}
              limits={membership.limits}
              photoStudioLimits={membership.photoStudioLimits}
              canManage={permissionKeys.includes(MEMBERSHIPS_MANAGE_PERMISSION)}
              csrfToken={csrfToken}
              zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
            />
          )}
          {canViewPhotoStudio ? (
            <PhotoStudioCard
              studio={photoStudio}
              grant={membership?.membership.entitlements.photoStudio ?? null}
              showGrant={membership !== null}
              zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
            />
          ) : null}
          {permissionKeys.includes(SETTINGS_EDIT_PERMISSION) ? (
            <AiAccessCard
              sellerId={sellerId}
              csrfToken={csrfToken}
              initial={aiAccess}
              canView={permissionKeys.includes(SELLER_VIEW_PERMISSION)}
            />
          ) : null}
          {permissionKeys.includes(BLOG_ACCESS_PERMISSION) ||
          permissionKeys.includes(SELLER_VIEW_PERMISSION) ? (
            <BlogAccessCard
              sellerId={sellerId}
              csrfToken={csrfToken}
              initial={blogAccess}
              canView={permissionKeys.includes(SELLER_VIEW_PERMISSION)}
              canEdit={permissionKeys.includes(BLOG_ACCESS_PERMISSION)}
            />
          ) : null}
        </SaveGroup>
      );
    } else {
      const [commission, terms] = await Promise.all([
        loadCommission(sellerId, permissionKeys.includes(SETTLEMENT_VIEW_PERMISSION)),
        loadTerms(sellerId, permissionKeys.includes(TERMS_VIEW_PERMISSION)),
      ]);
      const canViewHolds = permissionKeys.includes(HOLD_VIEW_PERMISSION);
      // List paging (settings): page numbers only when the Market says so; a value that cannot be
      // read (or may not be read) means Previous and next. Read only for the lists that need it.
      const [mode, host] =
        commission.kind === 'ok' || canViewHolds
          ? await Promise.all([
              serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
              headers(),
            ])
          : [null, null];
      const paging =
        mode?.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
      const marketId =
        host === null ? '' : (panelHostFor(panelConfig(), host.get('host'))?.marketId ?? '');
      const zone = localZone(gate.session.timezone, gate.session.marketTimezone);
      panel = (
        <>
          {canViewHolds ? (
            <SaveGroup kind="now" {...groupText('now')}>
              <PayoutHoldsCard
                sellerId={sellerId}
                paging={paging}
                accountId={gate.session.accountId}
                marketId={marketId}
                zone={zone}
                canPlace={permissionKeys.includes(HOLD_PLACE_PERMISSION)}
                csrfToken={csrfToken}
              />
            </SaveGroup>
          ) : null}
          {commission.kind !== 'ok' && terms === null ? null : (
            <SaveGroup kind="own" {...groupText('own')}>
              {commission.kind !== 'ok' ? null : (
                <CommissionRateCard
                  initial={commission.rate}
                  canEdit={permissionKeys.includes(RATE_EDIT_PERMISSION)}
                  csrfToken={csrfToken}
                />
              )}
              {terms === null ? null : (
                <PayoutTermsCard
                  initial={terms}
                  canEdit={permissionKeys.includes(TERMS_EDIT_PERMISSION)}
                  csrfToken={csrfToken}
                />
              )}
            </SaveGroup>
          )}
          {commission.kind === 'ok' ? (
            <LedgerCard
              sellerId={sellerId}
              currency={commission.ledger.currency}
              initialTotals={commission.ledger.totals}
              paging={paging}
              accountId={gate.session.accountId}
              marketId={marketId}
              zone={zone}
              csrfToken={csrfToken}
            />
          ) : null}
          {commission.kind === 'unavailable' ? (
            <LoadError
              className="flex flex-col items-start gap-3 rounded-lg border border-line p-5"
              message={t('commission.ledger.unavailable')}
              retryLabel={t('load.retry')}
            />
          ) : null}
        </>
      );
    }
    if (tab === 'activity') {
      // List paging (settings) as the Money tab reads it: page numbers only when the Market says so.
      const [mode, host] = await Promise.all([
        serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
        headers(),
      ]);
      panel = (
        <ActivityList
          sellerId={sellerId}
          paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
          accountId={gate.session.accountId}
          marketId={panelHostFor(panelConfig(), host.get('host'))?.marketId ?? ''}
          zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
          auditLog={canSeeAuditLog(permissionKeys)}
          csrfToken={csrfToken}
        />
      );
    }
    return shell(
      <div className="flex flex-col gap-6">
        {header}
        {tabs}
        {panel}
      </div>,
    );
  }
  if (result.kind === 'forbidden') return message('no-access');
  if (result.kind === 'not-found') return message('not-found');
  if (result.kind === 'conflict') {
    // Nothing submitted yet: the page shows where the seller stands instead of a dead end.
    const [progress, registerCheck] = await Promise.all([
      loadProgress(sellerId, gate.session.permissionKeys),
      loadRegisterCheck(sellerId, gate.session.permissionKeys),
    ]);
    const registerNow = askable(registerCheck);
    const zone = localZone(gate.session.timezone, gate.session.marketTimezone);
    return progress === null
      ? message('no-revision')
      : shell(
          <div className="flex flex-col gap-6">
            <ProgressView
              progress={progress}
              zone={zone}
              csrfToken={
                gate.session.permissionKeys.includes(REMINDER_PERMISSION)
                  ? gate.session.csrfToken
                  : null
              }
            />
            {registerNow === null ? null : (
              <RegisterNowCard
                sellerId={sellerId}
                check={registerNow}
                csrfToken={gate.session.csrfToken}
                zone={zone}
              />
            )}
            {registerCheck?.registerNameStored === true &&
            gate.session.permissionKeys.includes(DECIDE_PERMISSION) ? (
              <RegisterNameCard
                sellerId={sellerId}
                csrfToken={gate.session.csrfToken}
                waiting={false}
                name={null}
              />
            ) : null}
          </div>,
        );
  }
  return message('unavailable');
}

/** Where the seller's saved number stands; null when the role may not see it or it cannot be read. */
async function loadRegisterCheck(
  sellerId: string,
  permissionKeys: readonly string[],
): Promise<RegisterCheckRead | null> {
  if (!permissionKeys.includes(CHECK_PERMISSION)) return null;
  const read = await serverGet<RegisterCheckRead>(registerCheckPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}

/** The check when the register can be asked again: the Market has a lookup and a number is saved. */
const askable = (check: RegisterCheckRead | null): RegisterCheckRead | null =>
  check?.lookup === 'configured' && check.identifierSaved ? check : null;

/** Where a seller with no submission stands, or null when the role cannot see it or it fails. */
async function loadProgress(
  sellerId: string,
  permissionKeys: readonly string[],
): Promise<SellerProgress | null> {
  if (!permissionKeys.includes(LIST_PERMISSION)) return null;
  const read = await serverGet<SellerProgress>(progressPath(sellerId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return read.kind === 'ok' ? read.body : null;
}
