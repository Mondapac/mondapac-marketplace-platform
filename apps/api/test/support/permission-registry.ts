import {
  effectiveKeysOf,
  registryView,
  type EffectiveKeyResolver,
} from '../../src/modules/identity/application/access/effective-keys';
import { ASSISTANT_PERMISSIONS } from '../../src/modules/assistant/contracts/permissions';
import { CART_PERMISSIONS } from '../../src/modules/cart/contracts/permissions';
import { ENGAGEMENT_PERMISSIONS } from '../../src/modules/engagement/contracts/permissions';
import { LANGUAGES_PERMISSIONS } from '../../src/modules/languages/contracts/permissions';
import { MEMBERSHIPS_PERMISSIONS } from '../../src/modules/memberships/contracts/permissions';
import { AGENTS_PERMISSIONS } from '../../src/modules/agents/contracts/permissions';
import { LOYALTY_PERMISSIONS } from '../../src/modules/loyalty/contracts/permissions';
import { MARKETING_PERMISSIONS } from '../../src/modules/marketing/contracts/permissions';
import { LEGAL_PERMISSIONS } from '../../src/modules/legal/contracts/permissions';
import { BLOG_PERMISSIONS } from '../../src/modules/blog/contracts/permissions';
import { CUSTOMERS_PERMISSIONS } from '../../src/modules/customers/contracts/permissions';
import { CATALOG_PERMISSIONS } from '../../src/modules/catalog/contracts/permissions';
import { CERTIFICATION_PERMISSIONS } from '../../src/modules/certification/contracts/permissions';
import { COMMISSION_PAYOUTS_PERMISSIONS } from '../../src/modules/commission-payouts/contracts/permissions';
import { IDENTITY_PERMISSIONS } from '../../src/modules/identity/contracts/permissions';
import { INVENTORY_PERMISSIONS } from '../../src/modules/inventory/contracts/permissions';
import { NOTIFICATIONS_PERMISSIONS } from '../../src/modules/notifications/contracts/permissions';
import { ORDERING_PERMISSIONS } from '../../src/modules/ordering/contracts/permissions';
import { PAYMENTS_PERMISSIONS } from '../../src/modules/payments/contracts/permissions';
import { PRICING_PERMISSIONS } from '../../src/modules/pricing/contracts/permissions';
import { SELLERS_PERMISSIONS } from '../../src/modules/sellers/contracts/permissions';
import { SHIPPING_PERMISSIONS } from '../../src/modules/shipping/contracts/permissions';
import { STOREFRONT_PERMISSIONS } from '../../src/modules/storefront/contracts/permissions';
import { PROMOTIONS_PERMISSIONS } from '../../src/modules/promotions/contracts/permissions';
import { REPORTING_PERMISSIONS } from '../../src/modules/reporting/contracts/permissions';
import { REVIEWS_PERMISSIONS } from '../../src/modules/reviews/contracts/permissions';
import { SECURITY_PERMISSIONS } from '../../src/modules/security/contracts/permissions';
import { SETTINGS_PERMISSIONS } from '../../src/modules/settings/contracts/permissions';
import { SYSTEM_REQUESTS_PERMISSIONS } from '../../src/modules/system-requests/contracts/permissions';
import { WALLET_PERMISSIONS } from '../../src/modules/wallet/contracts/permissions';
import { TAX_PERMISSIONS } from '../../src/modules/tax/contracts/permissions';
import { PermissionRegistry } from '../../src/platform/authz/permission-registry';

/**
 * The permission registry as the application builds it (identity slice 8a-1): the real
 * catalogues of every module that declares keys, pushed and sealed. For unit tests that need
 * "the real registry" without booting the application; the contracts test checks that the
 * booted registry holds exactly these catalogues.
 */
export function realPermissionRegistry(): PermissionRegistry {
  const registry = new PermissionRegistry();
  registry.register('identity', IDENTITY_PERMISSIONS);
  registry.register('sellers', SELLERS_PERMISSIONS);
  registry.register('catalog', CATALOG_PERMISSIONS);
  registry.register('certification', CERTIFICATION_PERMISSIONS);
  registry.register('inventory', INVENTORY_PERMISSIONS);
  registry.register('ordering', ORDERING_PERMISSIONS);
  registry.register('payments', PAYMENTS_PERMISSIONS);
  registry.register('pricing', PRICING_PERMISSIONS);
  registry.register('shipping', SHIPPING_PERMISSIONS);
  registry.register('commission-payouts', COMMISSION_PAYOUTS_PERMISSIONS);
  registry.register('notifications', NOTIFICATIONS_PERMISSIONS);
  registry.register('assistant', ASSISTANT_PERMISSIONS);
  registry.register('customers', CUSTOMERS_PERMISSIONS);
  registry.register('tax', TAX_PERMISSIONS);
  registry.register('reviews', REVIEWS_PERMISSIONS);
  registry.register('settings', SETTINGS_PERMISSIONS);
  registry.register('security', SECURITY_PERMISSIONS);
  registry.register('promotions', PROMOTIONS_PERMISSIONS);
  registry.register('wallet', WALLET_PERMISSIONS);
  registry.register('storefront', STOREFRONT_PERMISSIONS);
  registry.register('blog', BLOG_PERMISSIONS);
  registry.register('system-requests', SYSTEM_REQUESTS_PERMISSIONS);
  registry.register('cart', CART_PERMISSIONS);
  registry.register('engagement', ENGAGEMENT_PERMISSIONS);
  registry.register('languages', LANGUAGES_PERMISSIONS);
  registry.register('legal', LEGAL_PERMISSIONS);
  registry.register('memberships', MEMBERSHIPS_PERMISSIONS);
  registry.register('agents', AGENTS_PERMISSIONS);
  registry.register('loyalty', LOYALTY_PERMISSIONS);
  registry.register('marketing', MARKETING_PERMISSIONS);
  registry.register('reporting', REPORTING_PERMISSIONS);
  registry.seal();
  return registry;
}

/** The resolver `EFFECTIVE_KEY_RESOLVER` binds, over {@link realPermissionRegistry}. */
export function realEffectiveKeys(
  registry: PermissionRegistry = realPermissionRegistry(),
): EffectiveKeyResolver {
  const view = registryView(registry);
  return (subject) => effectiveKeysOf(subject, view);
}
