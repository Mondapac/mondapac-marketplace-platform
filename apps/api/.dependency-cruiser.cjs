// Architecture boundaries of the modular monolith, enforced in CI (ADR-0008 decision 6,
// ADR-0004 decision 3). Paths are relative to apps/api; the shared kernel, reached through
// the `paths` of tsconfig.json, appears as `../../packages/shared-kernel/...`. Every rule has
// a deliberate violation in test/boundary-fixtures/, asserted by test/boundaries.spec.ts.
// The rule numbers in comments are those of platform-foundations design 8.2.

// The one file that builds authenticated actors (identity design 4 rule 1; slice 2).
const AUTHENTICATOR_FILE = 'src/modules/identity/application/access/session-authenticator\\.ts';

// Modules that `identity` may import, through their index.ts only. Empty by decision
// (ADR-0018 decision 4, ADR-0020 A9): `legal` joins only by a named decision at its gate.
const IDENTITY_MAY_IMPORT = [];

// The seller-access contract of identity (sellerAccessOf, listRegisteredSellers): the one file
// besides index.ts that another module may import, and only `sellers` does (ADR-0022 decision 6,
// Ali's condition at sellers G2). It is not exported by identity's index.ts.
const SELLER_ACCESS_CONTRACT_FILE =
  '^src/modules/identity/contracts/seller-access\\.contract\\.ts$';

// The approved-seller-zones contract of sellers (ApprovedSellerZonesReader, APPROVED_SELLER_ZONES):
// the second file besides index.ts that another module may import, and only certification's
// application layer does (sellers design 7.1a; Hassan L4). It is not exported by sellers' index.ts.
// identity's agent join facade: a restricted contract, only for agents' join adapter (part 3b).
const AGENT_JOIN_CONTRACT_FILE = '^src/modules/identity/contracts/agent-join\\.facade\\.ts$';
// identity's short-lived sign-up sources: account ids, only for reporting's roll-up adapter.
const SIGN_UP_SOURCES_CONTRACT_FILE =
  '^src/modules/identity/contracts/sign-up-sources\\.facade\\.ts$';
// identity's binding of the buyer sign-in switches: only settings' binding module sets them.
const SIGN_IN_SWITCHES_BINDING_FILE =
  '^src/modules/identity/contracts/sign-in-switches\\.binding\\.ts$';
// identity's binding of the purge mark: only sellers' binding module sets it.
const SELLER_PURGE_MARK_BINDING_FILE =
  '^src/modules/identity/contracts/seller-purge-mark\\.binding\\.ts$';
const APPROVED_SELLER_ZONES_CONTRACT_FILE =
  '^src/modules/sellers/contracts/approved-seller-zones\\.contract\\.ts$';

// The file of `@NoMarketContext()` and the only files that may import it (design 8.2 rule 6,
// CTO decision of slice 0 item 3): the guard reads the exemption, the health controller uses
// it. Both files export only their own names (asserted in boundaries.spec.ts).
// inventory's ordering port: importable by ordering only (rule inventory-ordering-port-is-for-ordering).
const INVENTORY_ORDERING_PORT_FILE = '^src/modules/inventory/contracts/ordering-port\\.ts$';
const CULTURE_DEMOTE_PORT_FILE = '^src/modules/sellers/contracts/culture-demote\\.port\\.ts$';
// assistant's admin-notice contract (the spend-cap event and the permission that reads its
// notice): importable by notifications only. assistant imports notifications (support contact),
// so notifications cannot take these from assistant's index.ts without a cycle.
const ASSISTANT_ADMIN_NOTICE_CONTRACT_FILE =
  '^src/modules/assistant/contracts/admin-notice\\.contract\\.ts$';
// sellers' tax-registration contract: importable by tax's and by reporting's one adapter only (rule
// seller-tax-registration-contract-is-for-tax; ADR-0073 decision 2.1).
const SELLER_TAX_REGISTRATION_CONTRACT_FILE =
  '^src/modules/sellers/contracts/seller-tax-registration\\.contract\\.ts$';
// The two payout conditions other modules answer (commission-payouts design 4.6, conditions 5 and 6):
// importable by the payout adapter and its provider file only.
const OWNER_SECOND_FACTOR_CONTRACT_FILE =
  '^src/modules/identity/contracts/seller-owner-second-factor\\.contract\\.ts$';
const BUSINESS_RECHECK_CONTRACT_FILE =
  '^src/modules/sellers/contracts/seller-business-recheck\\.contract\\.ts$';
const PAYOUT_PREREQUISITE_READERS = [
  '^src/modules/commission-payouts/infrastructure/identity-sellers-payout-prerequisites\\.ts$',
  '^src/modules/commission-payouts/infrastructure/commission-payouts-providers\\.ts$',
  '\\.spec\\.ts$',
];

// tax's adviser topics: may the platform's money be used for this yet (ADR-0073 decision 4)? Only the
// readers below import it (rule tax-topics-contract-is-for-its-readers), each in its Nest module, its
// provider file and one adapter behind a port of its own.
const TAX_TOPICS_CONTRACT_FILE = '^src/modules/tax/contracts/adviser-topics\\.contract\\.ts$';
const TAX_TOPICS_READERS = [
  '^src/modules/commission-payouts/commission-payouts\\.module\\.ts$',
  '^src/modules/commission-payouts/infrastructure/(commission-payouts-providers|config-commission-policy|topics-commission-document-gate)\\.ts$',
  '^src/modules/loyalty/loyalty\\.module\\.ts$',
  '^src/modules/loyalty/infrastructure/(loyalty-providers|config-loyalty-policy)\\.ts$',
  '^src/modules/marketing/marketing\\.module\\.ts$',
  '^src/modules/marketing/infrastructure/(marketing-providers|config-marketing-policy)\\.ts$',
  '^src/modules/memberships/memberships\\.module\\.ts$',
  '^src/modules/memberships/infrastructure/(memberships-providers|config-market-facts)\\.ts$',
  '^src/modules/ordering/infrastructure/(ordering-providers|topics-invoice-gate)\\.ts$',
  '^src/modules/promotions/infrastructure/(promotions-providers|config-promotions-policy)\\.ts$',
  '^src/modules/sellers/seller-tax-topics\\.module\\.ts$',
  '^src/modules/reporting/reporting\\.module\\.ts$',
  '^src/modules/reporting/infrastructure/(own-tax-providers|facade-own-tax-sources)\\.ts$',
];

// tax's answer whether Mondapac itself is registered (ADR-0073 decision 6). Only the payout run and
// the tax report, each by a provider file and adapter, import it (rule own-tax-status-contract-is-for-its-readers).
const OWN_TAX_STATUS_CONTRACT_FILE = '^src/modules/tax/contracts/own-tax-status\\.contract\\.ts$';
const OWN_TAX_STATUS_READERS = [
  '^src/modules/commission-payouts/infrastructure/(commission-payouts-providers|own-tax-status-prerequisite)\\.ts$',
  // Analytics > Tax: which days count as registered, under a protected key of its own.
  '^src/modules/reporting/infrastructure/(own-tax-providers|facade-own-tax-sources)\\.ts$',
];

// tax's rule for the tax on Mondapac's commission (ADR-0073 decision 7). Only the seller ledger's provider
// file and adapter import it (rule commission-tax-contract-is-for-the-ledger).
const COMMISSION_TAX_CONTRACT_FILE = '^src/modules/tax/contracts/commission-tax\\.contract\\.ts$';
const COMMISSION_TAX_READERS = [
  '^src/modules/commission-payouts/infrastructure/(commission-payouts-providers|facade-commission-tax)\\.ts$',
];

const MARKET_EXEMPTION_FILE = '^src/platform/market-context/no-market-context\\.decorator\\.ts$';
const MARKET_EXEMPTION_IMPORTERS = [
  '^src/platform/market-context/market-context\\.guard\\.ts$',
  '^src/platform/health/health\\.controller\\.ts$',
];

// The one model entry point of platform/ai (ADR-0019 R2, R7): the gateway and the provider behind
// it. Besides platform/ai itself, only the files on this checked-in allow-list import them; the
// port's types (model-provider.ts) carry no call and may be imported by an AI module's ports.
const MODEL_ENTRY_ALLOW_LIST = [
  '^src/platform/ai/',
  '^src/app\\.module\\.ts$',
  '^src/modules/assistant/infrastructure/gateway-assistant-runtime\\.ts$',
  '^src/modules/assistant/infrastructure/assistant-providers\\.ts$',
  // The AI description writer (AIS-03; catalog design 13.3): its model adapter and the providers file.
  '^src/modules/catalog/infrastructure/gateway-description-writer-model\\.ts$',
  // The label photo reading (diet and allergen plan 8b, DA2 part 5; ADR-0061): its model adapter.
  '^src/modules/catalog/infrastructure/gateway-label-read-model\\.ts$',
  '^src/modules/catalog/infrastructure/catalog-providers\\.ts$',
];

// The files that import the gateway's usage report port (G7): a module's providers file takes the
// handle for its own capabilities, and its adapters use it. Never a domain/ or application/ file.
const AI_USAGE_REPORT_ALLOW_LIST = [
  '^src/modules/assistant/infrastructure/assistant-providers\\.ts$',
  '^src/modules/assistant/infrastructure/prisma-spend\\.repository\\.ts$',
  '^src/modules/assistant/infrastructure/prisma-insights\\.repository\\.ts$',
];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      // Rule 1.
      name: 'platform-does-not-import-modules',
      comment:
        'platform/ is below the modules: it may not import any module, not even through its ' +
        "index.ts (ADR-0018 decision 4). Modules implement platform's ports instead.",
      severity: 'error',
      from: { path: '^src/platform/' },
      to: { path: '^src/modules/' },
    },
    {
      // Rule 2.
      name: 'identity-imports-no-module',
      comment:
        'identity imports no other module, not even through its index.ts (identity brief R7, ' +
        'ADR-0018 decision 4, ADR-0020 A9). The allow-list IDENTITY_MAY_IMPORT is empty.',
      severity: 'error',
      from: { path: '^src/modules/identity/' },
      to: {
        path: '^src/modules/',
        pathNot: [
          '^src/modules/identity/',
          ...IDENTITY_MAY_IMPORT.map((module) => `^src/modules/${module}/index\\.ts$`),
        ],
      },
    },
    {
      // Catalog design 15.1 slice P1 (ADR-0024 decision 5): "sellable now" is composed by cart
      // and ordering, never by catalog.
      name: 'catalog-imports-neither-pricing-nor-inventory',
      comment:
        'catalog imports neither pricing nor inventory, not even through their index.ts ' +
        '(ADR-0024 decision 5, catalog design 9.1): no price, stock or "sellable now" in any ' +
        'catalog answer. Those modules consume catalog events and its facade instead.',
      severity: 'error',
      from: { path: '^src/modules/catalog/' },
      to: { path: '^src/modules/(pricing|inventory)/' },
    },
    {
      // Pricing design 6.5 (ADR-0024 decision 2; Hassan H-D1 condition 1): Cost has its own store,
      // and only the Cost use cases reach it.
      name: 'pricing-cost-store-only-in-cost-use-cases',
      comment:
        "Only pricing's Cost use cases (application/use-cases/*cost*), the Cost store " +
        '(infrastructure/cost/) and the Nest module that binds it import the Cost repository ' +
        'port, so no price use case, facade, job or subscriber can load a Cost (pricing design ' +
        '6.5; H-D1).',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/pricing/application/use-cases/[^/]*cost[^/]*\\.ts$',
          '^src/modules/pricing/infrastructure/cost/',
          '^src/modules/pricing/pricing\\.module\\.ts$',
        ],
      },
      to: { path: '^src/modules/pricing/application/ports/cost-series\\.repository\\.ts$' },
    },
    {
      // Pricing design 6.5: the Cost type never reaches a facade, an event, a log or a response
      // other than the seller's own Cost route.
      name: 'pricing-cost-type-only-on-cost-paths',
      comment:
        "pricing's Cost domain (domain/cost/) is imported only by itself, the Cost use cases and " +
        'the Cost repository port, the Cost store (infrastructure/cost/) and the Cost route ' +
        '(presentation/http/cost/): contracts/, facades, events, audit and price use cases never ' +
        'see a Cost type (pricing design 6.5; "contracts/ exports no Cost type").',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/pricing/domain/cost/',
          '^src/modules/pricing/application/use-cases/[^/]*cost[^/]*\\.ts$',
          '^src/modules/pricing/application/ports/cost-series\\.repository\\.ts$',
          '^src/modules/pricing/infrastructure/cost/',
          '^src/modules/pricing/presentation/http/cost/',
        ],
      },
      to: { path: '^src/modules/pricing/domain/cost/' },
    },
    {
      // Pricing design 6.5 (Hassan, PR 7 review H1): the Cost use cases return a Cost, so only
      // the Cost route and the Nest module that binds them reach them.
      name: 'pricing-cost-use-cases-only-on-cost-paths',
      comment:
        "pricing's Cost use cases (application/use-cases/*cost*) are imported only by each other, " +
        'the Cost route (presentation/http/cost/) and the Nest module that binds them: no facade, ' +
        'job, subscriber or price use case reaches a Cost through them (pricing design 6.5).',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/pricing/application/use-cases/[^/]*cost[^/]*\\.ts$',
          '^src/modules/pricing/presentation/http/cost/',
          '^src/modules/pricing/pricing\\.module\\.ts$',
        ],
      },
      to: { path: '^src/modules/pricing/application/use-cases/[^/]*cost[^/]*\\.ts$' },
    },
    {
      // Rule 3.
      name: 'temporal-only-through-kernel',
      comment:
        'Temporal comes from @mondapac/shared-kernel only (ADR-0015 decision 4, ADR-0020 ' +
        'decision 7). The pattern matches the bare specifier, because pnpm does not resolve ' +
        'the polyfill from apps/api, and also a resolved path, should hoisting ever change.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '(^|/node_modules/)(temporal-polyfill|@js-temporal/polyfill)(/|$)' },
    },
    {
      // Rule 6.
      name: 'market-exemption-is-platform-only',
      comment:
        'Only the market guard and the health controller may import @NoMarketContext() (ADR-0015 ' +
        'decision 3: only health and docs are exempt). An allow-list of importers, so that a ' +
        're-export cannot carry the exemption elsewhere.',
      severity: 'error',
      from: { pathNot: MARKET_EXEMPTION_IMPORTERS },
      to: { path: MARKET_EXEMPTION_FILE },
    },
    {
      // Not in 8.2: the security review of slice 0 item 4 (M2). The factory is global, so the
      // import rules alone did not stop a module from reaching it through MarketContextModule,
      // a barrel or Nest's metadata, or from copying the health controller's exemption.
      name: 'market-context-only-through-the-decorator',
      comment:
        'A module takes its Market from @Market() and imports nothing else from ' +
        'platform/market-context/ or platform/health/: no factory, module, guard, tenant, ' +
        'exemption or health controller.',
      severity: 'error',
      from: { path: '^src/modules/' },
      to: {
        path: '^src/platform/(market-context|health)/',
        pathNot: '^src/platform/market-context/market\\.decorator\\.ts$',
      },
    },
    {
      // W3 of platform-foundations 8.2 (identity slice 1d).
      name: 'market-context-is-attached-by-the-guard',
      comment:
        'The request-to-Market map is imported only by MarketContextGuard, which attaches a ' +
        "request's Market, and by the @Market() decorator file, which reads it.",
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/market-context/market-context\\.guard\\.ts$',
          '^src/platform/market-context/market\\.decorator\\.ts$',
        ],
      },
      to: { path: '^src/platform/market-context/attached-market-context\\.ts$' },
    },
    {
      // Platform-foundations 5.2 rule 4 (identity slice 1d), the same shape as W3.
      name: 'request-actor-is-attached-by-the-actor-guard',
      comment:
        "The request-to-actor map is imported only by ActorGuard, which attaches a request's " +
        'actor, and by the @Call() decorator file, which builds the CallContext from it.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/call-context/actor\\.guard\\.ts$',
          '^src/platform/call-context/call-context\\.decorator\\.ts$',
        ],
      },
      to: { path: '^src/platform/call-context/request-actor\\.ts$' },
    },
    {
      // Rule 8.
      name: 'kernel-testing-only-in-tests',
      comment:
        'The fakes of @mondapac/shared-kernel/testing are never bound in a running process: ' +
        'src/ (spec files are excluded) and the kernel itself may not import them. The subpath ' +
        "resolves through tsconfig.json's paths to the kernel's src/testing.ts; dist/ and the " +
        'bare specifier are matched as well.',
      severity: 'error',
      from: { path: ['^src/', 'packages/shared-kernel/src/'] },
      to: {
        path: [
          'packages/shared-kernel/src/testing\\.ts$',
          'packages/shared-kernel/dist/testing\\.(js|d\\.ts)$',
          '^@mondapac/shared-kernel/testing$',
        ],
      },
    },
    {
      // Not in 8.2: Bagher's (qc-release-manager) condition (a) for slice 0 item 4.
      name: 'kernel-only-through-package-entries',
      comment:
        'Outside the kernel, code reaches it only by its package names (@mondapac/shared-kernel ' +
        'and its /testing, /contexts and /authenticated-actor entries), never by a path into ' +
        'its src/ or dist/ and never by a deeper subpath: minting must stay inside the kernel, ' +
        'in one copy per process.',
      severity: 'error',
      from: { pathNot: 'packages/shared-kernel/' },
      to: {
        path: [
          'packages/shared-kernel/(src|dist)/',
          '^@mondapac/shared-kernel/(?!(testing|contexts|authenticated-actor)$)',
        ],
        // The package names resolve through tsconfig.json's paths, which marks them aliased.
        dependencyTypesNot: ['aliased'],
      },
    },
    {
      // Rule 5 of 8.2 for the slice 1c constructors (identity slice 1c; foundations 3.7, 5.2).
      // ESLint's rule 5 matches names; this rule closes the entry itself, so no import form,
      // barrel or alias outside platform/ reaches the constructors.
      name: 'contexts-are-built-by-platform',
      comment:
        'Only the platform entry adapters build actors and call contexts: nothing outside ' +
        'src/platform/ imports @mondapac/shared-kernel/contexts. A module receives its ' +
        'CallContext from the adapter that called it; it never mints a system actor.',
      severity: 'error',
      from: { pathNot: ['^src/platform/', 'packages/shared-kernel/'] },
      to: {
        path: [
          'packages/shared-kernel/src/contexts\\.ts$',
          'packages/shared-kernel/dist/contexts\\.(js|d\\.ts)$',
          '^@mondapac/shared-kernel/contexts$',
        ],
      },
    },
    {
      // Rule 5 of 8.2 for the authenticated actor (identity slice 2; identity design 4 rule 1,
      // foundations 3.7): "built only by identity's Authenticator (one file)".
      name: 'authenticated-actor-is-built-by-the-authenticator',
      comment:
        "Only identity's Authenticator, the one file that builds actors from a valid session, " +
        'imports @mondapac/shared-kernel/authenticated-actor. No other module, no other file ' +
        'of identity and no platform code mints an authenticated actor.',
      severity: 'error',
      from: {
        pathNot: [`^${AUTHENTICATOR_FILE}$`, 'packages/shared-kernel/'],
      },
      to: {
        path: [
          'packages/shared-kernel/src/authenticated-actor\\.ts$',
          'packages/shared-kernel/dist/authenticated-actor\\.(js|d\\.ts)$',
          '^@mondapac/shared-kernel/authenticated-actor$',
        ],
      },
    },
    {
      // Rule 9 of 8.2, first half (identity design 5.2; foundations 6.4 row 2).
      name: 'use-cases-are-the-only-way-in',
      comment:
        'An entry point of a module (presentation/, which holds controllers, jobs/ and ' +
        'subscribers/; contracts/; and every *.facade.ts implementation) imports from its ' +
        "module's application/ only use-cases/*.use-case.ts, so the UseCaseGate runs for " +
        "everything an entry point reaches. The module's index.ts is an entry point too " +
        '(security review of slice 1c, L2).',
      severity: 'error',
      from: {
        path: '^src/modules/([^/]+)/(?:presentation/|contracts/|index\\.ts$|.+\\.facade\\.ts$)',
      },
      to: {
        path: '^src/modules/$1/application/',
        pathNot: '^src/modules/$1/application/use-cases/[^/]+\\.use-case\\.ts$',
      },
    },
    {
      // Rule 9 of 8.2, second half (identity design 5.2).
      name: 'repositories-stay-behind-use-cases',
      comment:
        'A repository (a *.repository.ts file) is imported only by application/ and ' +
        "infrastructure/ of a module, and by the module's Nest module, which binds the " +
        'implementation to its port. Controllers, jobs, subscribers and facades go through a ' +
        'use case.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/[^/]+/(application|infrastructure)/',
          '^src/modules/[^/]+/[^/]+\\.module\\.ts$',
        ],
      },
      to: { path: '^src/modules/[^/]+/.+\\.repository\\.ts$' },
    },
    {
      // Security review of slice 1c, M1.
      name: 'use-case-gate-is-built-by-authz',
      comment:
        'Only platform/authz/ imports the gate file, which holds the factory that builds a ' +
        'UseCaseGate: a gate built elsewhere could bind a lenient registry or check. Modules ' +
        'inject USE_CASE_GATE from the platform/authz barrel.',
      severity: 'error',
      from: { pathNot: '^src/platform/authz/' },
      to: { path: '^src/platform/authz/use-case-gate\\.ts$' },
    },
    {
      // Security review of slice 1c, M1.
      name: 'modules-reach-authz-through-its-barrel',
      comment:
        'A module imports from platform/authz/ only its index.ts: the base class, the ' +
        "declaration types, the permission helpers, the answers and the gate's token and type.",
      severity: 'error',
      from: { path: '^src/(?:modules|verticals)/' },
      to: { path: '^src/platform/authz/', pathNot: '^src/platform/authz/index\\.ts$' },
    },
    {
      // Security review of slice 1c, L3.
      name: 'subject-keys-only-in-infrastructure',
      comment:
        'Encrypting or hashing a field is persistence work: in a module, only infrastructure/ ' +
        'uses the SubjectKeyService.',
      severity: 'error',
      from: {
        path: '^src/(?:modules|verticals)/',
        pathNot: '^src/modules/[^/]+/infrastructure/',
      },
      to: { path: '^src/platform/subject-keys/' },
    },
    {
      // Security review of slice 1c, L3.
      name: 'subject-keys-only-through-the-port',
      comment:
        'A module reaches subject keys through the port (subject-key-service.ts) and its labels ' +
        '(labels.ts) only: never the wrapper, the key store or the implementation.',
      severity: 'error',
      from: { path: '^src/(?:modules|verticals)/' },
      to: {
        path: '^src/platform/subject-keys/',
        pathNot: '^src/platform/subject-keys/(?:subject-key-service|labels)\\.ts$',
      },
    },
    {
      // ADR-0080 decision 5.
      name: 'connections-only-through-the-port',
      comment:
        'A module reads the keys of outside services through the port (connections.ts), in its ' +
        'infrastructure/ or Nest module. Only settings, whose use cases own the Connections page, ' +
        'reaches the store, the vault and the live snapshot. The rest of the platform is held to the ' +
        'port too; only persistence/ implements the store, and the root module mounts the Nest module.',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: '^src/(?:modules/settings|platform/(?:connections|persistence))/',
      },
      to: {
        path: '^src/platform/connections/',
        pathNot: '^src/platform/connections/connections(?:\\.module)?\\.ts$',
      },
    },
    {
      name: 'connections-never-in-domain-or-application',
      comment:
        'A key is used by the adapter that calls the service, never by a rule or a use case.',
      severity: 'error',
      from: {
        path: '^src/(?:modules|verticals)/[^/]+/(?:domain|application|presentation|contracts)/',
        pathNot: '^src/modules/settings/application/',
      },
      to: {
        path: '^src/platform/connections/',
        pathNot: '^src/platform/connections/connection-(?:service|store)\\.ts$',
      },
    },
    {
      name: 'stripe-keys-only-in-the-stripe-adapters',
      comment:
        'The Stripe keys (platform/stripe) are read by the adapters that call Stripe and by the one ' +
        'that keeps payout runs closed for a live key (ADR-0080 decision 9), nowhere else.',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot:
          '^src/(?:platform/stripe|modules/(?:ordering|payments|commission-payouts)/infrastructure)/',
      },
      to: { path: '^src/platform/stripe/' },
    },
    {
      name: 'model-entry-only-from-the-allow-list',
      comment:
        'A model is called only through platform/ai (ADR-0019 R7), and only the files on ' +
        'MODEL_ENTRY_ALLOW_LIST import its entry point (R2): never a domain/ file, a decision ' +
        'use case or a module without an approved AI use.',
      severity: 'error',
      from: { pathNot: MODEL_ENTRY_ALLOW_LIST },
      to: {
        path: '^src/platform/ai/',
        // Types and registration only, no model call: a module's ports use the request shape, every
        // module registers its capabilities, and sellers implements the seller-switch port.
        pathNot: [
          '^src/platform/ai/model-provider\\.ts$',
          '^src/platform/ai/capability\\.ts$',
          '^src/platform/ai/capability-registry\\.ts$',
          '^src/platform/ai/seller-ai-switch\\.ts$',
          // The gateway-settings port (G4); rule ai-gateway-controls-only-from-settings limits it.
          '^src/platform/ai/gateway-controls\\.ts$',
          // The External models tab's server checks (G4b); rule ai-model-choices-only-from-settings
          // limits it.
          '^src/platform/ai/model-choices\\.ts$',
          // The AI Models page's usage read (G5e): numbers only, no model call. Rule
          // ai-model-usage-only-from-settings limits it.
          '^src/platform/ai/usage/ai-model-usage\\.ts$',
          // The Mondapac Intelligence tab's rollback read (G6e2): numbers only, no model call. Rule
          // ai-in-house-rollback-status-only-from-settings limits it.
          '^src/platform/ai/own-model/in-house-rollback-status\\.ts$',
          // The usage store's port; rule ai-usage-store-only-in-persistence limits who imports it.
          '^src/platform/ai/usage/ai-usage-store\\.ts$',
          // A module's read of its own capability's usage (G7); no model call. Rule
          // ai-usage-report-only-from-the-allow-list limits who imports it.
          '^src/platform/ai/usage/ai-usage-report\\.ts$',
          // A module's evaluation suites (G4c): types and registration, no model call. Rule
          // ai-evaluation-suite-only-from-suite-files limits who imports it.
          '^src/platform/ai/evaluations/evaluation-suite\\.ts$',
          // The evaluation store's port (G4c); rule ai-evaluation-store-only-in-persistence limits it.
          '^src/platform/ai/evaluations/evaluation-store\\.ts$',
          // settings' port for evaluation runs and the playground (G4c); the model is called only
          // inside evaluations/. Rule ai-evaluation-control-only-from-settings limits it.
          '^src/platform/ai/evaluations/evaluation-control\\.ts$',
        ],
      },
    },
    {
      name: 'ai-evaluation-gateway-only-from-evaluations',
      comment:
        'The evaluation gateway (G4c; docs/design/domain/platform-ai.md section 8) runs a ' +
        'synthetic sample on a model without a recorded pass (ADR-0052 decision 3): only the ' +
        'evaluation runner, the control port and their providers file import it.',
      severity: 'error',
      from: { pathNot: '^src/platform/ai/evaluations/' },
      to: { path: '^src/platform/ai/evaluations/evaluation-gateway\\.ts$' },
    },
    {
      name: 'ai-evaluation-control-only-from-settings',
      comment:
        'Only settings starts and reads evaluation runs and the playground (G4c; ADR-0042): its ' +
        'module file and its evaluation and playground use cases.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/modules/settings/settings\\.module\\.ts$',
          '^src/modules/settings/application/use-cases/[a-z-]*(?:evaluation|playground)[a-z-]*\\.use-case\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/evaluations/evaluation-control\\.ts$' },
    },
    {
      name: 'ai-evaluation-suite-only-from-suite-files',
      comment:
        'A module declares its evaluation suites only in its contracts/ai-evaluation-suites.ts ' +
        'and registers them in its *.module.ts (G4c).',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/modules/[^/]+/contracts/ai-evaluation-suites\\.ts$',
          '\\.module\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/evaluations/evaluation-suite\\.ts$' },
    },
    {
      name: 'ai-evaluation-suites-reach-no-application-or-infrastructure',
      comment:
        "An evaluation suite is built from its module's domain (evaluation set, prompt builder, " +
        'guard) and contracts only: no application port or adapter reaches a model run (G4c).',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/contracts/ai-evaluation-suites\\.ts$' },
      to: { path: '^src/modules/[^/]+/(?:application|infrastructure)/' },
    },
    {
      name: 'ai-evaluation-store-only-in-persistence',
      comment:
        "The evaluation store's port (G4c; docs/design/domain/platform-ai.md section 10) is " +
        'implemented only by platform/persistence/ai-evaluations/ and bound only by ' +
        'PersistenceModule for AiModule, so no module reads or changes an evaluation run.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/platform/persistence/persistence\\.module\\.ts$',
          '^src/platform/persistence/ai-evaluations/',
        ],
      },
      to: { path: '^src/platform/ai/evaluations/evaluation-store\\.ts$' },
    },
    {
      name: 'ai-usage-store-only-in-persistence',
      comment:
        "The AI budget and usage store's port (docs/design/domain/platform-ai.md section 10) is " +
        'implemented only by platform/persistence/ai-usage/ and bound only by PersistenceModule ' +
        'for AiModule, so no module reads or changes the AI budget.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/platform/persistence/persistence\\.module\\.ts$',
          '^src/platform/persistence/ai-usage/',
        ],
      },
      to: { path: '^src/platform/ai/usage/ai-usage-store\\.ts$' },
    },
    {
      name: 'ai-usage-report-only-from-the-allow-list',
      comment:
        "A module reads its own AI capability's spend and keeps its cap-reached record through " +
        'the gateway port AiUsageReport (docs/design/domain/platform-ai.md section 10, G7) only ' +
        'from the infrastructure files on AI_USAGE_REPORT_ALLOW_LIST (Hassan, PR 1354).',
      severity: 'error',
      from: { pathNot: ['^src/platform/ai/', ...AI_USAGE_REPORT_ALLOW_LIST] },
      to: { path: '^src/platform/ai/usage/ai-usage-report\\.ts$' },
    },
    {
      name: 'ai-registration-only-from-module-files',
      comment:
        'A module registers its AI capabilities in its *.module.ts and declares them in ' +
        'contracts/ai-capabilities.ts; nothing else touches the registry or the spec type.',
      severity: 'error',
      from: { pathNot: ['^src/platform/ai/', '\\.module\\.ts$'] },
      to: { path: '^src/platform/ai/capability-registry\\.ts$' },
    },
    {
      name: 'ai-capability-spec-only-from-contracts',
      comment: "A capability is declared only in its owning module's contracts/ai-capabilities.ts.",
      severity: 'error',
      from: {
        pathNot: ['^src/platform/ai/', '^src/modules/[^/]+/contracts/ai-capabilities\\.ts$'],
      },
      to: { path: '^src/platform/ai/capability\\.ts$' },
    },
    {
      name: 'seller-ai-switch-only-from-sellers',
      comment:
        'Only sellers implements the seller-switch port (SEL-25; ADR-0019 decision 7): its module ' +
        'file and its adapter.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/app\\.module\\.ts$',
          '^src/modules/sellers/sellers\\.module\\.ts$',
          '^src/modules/sellers/infrastructure/facade-seller-ai-switch\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/seller-ai-switch\\.ts$' },
    },
    {
      name: 'ai-gateway-controls-only-from-settings',
      comment:
        "Only settings implements the AI Gateway's settings port (emergency stop and caps, G4; " +
        'docs/design/domain/platform-ai.md section 8) and its rollback-notice port (G6e2): its ' +
        'module file, its reader and its notice adapter.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/app\\.module\\.ts$',
          '^src/modules/settings/settings\\.module\\.ts$',
          '^src/modules/settings/application/ai-gateway-controls-reader\\.ts$',
          '^src/modules/settings/application/ai-in-house-rollback-notices\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/gateway-controls\\.ts$' },
    },
    {
      name: 'ai-model-choices-only-from-settings',
      comment:
        "Only settings checks a Market's AI model lists and in-house stages against the route catalogue (G4b, G6b; " +
        'docs/design/domain/platform-ai.md sections 7 and 8): its module file, the AI model ' +
        'use cases (with the panel revert, G4d3) and their shared checks.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/modules/settings/settings\\.module\\.ts$',
          '^src/modules/settings/application/use-cases/(?:view|change)-ai-models\\.use-case\\.ts$',
          // G6b: the Mondapac Intelligence tab (the in-house model's stages), same checks.
          '^src/modules/settings/application/use-cases/(?:view|change)-ai-in-house\\.use-case\\.ts$',
          // G4d3: the shared External models checks and the models page's panel revert.
          '^src/modules/settings/application/ai-model-checks\\.ts$',
          '^src/modules/settings/application/use-cases/revert-ai-models-setting\\.use-case\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/model-choices\\.ts$' },
    },
    {
      name: 'ai-model-usage-only-from-settings',
      comment:
        'Only settings reads the AI usage per model family and task type (G5e; docs/design/domain/' +
        'platform-ai.md section 8, Scorecard and Change preview): its module file and its usage use case.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/modules/settings/settings\\.module\\.ts$',
          '^src/modules/settings/application/use-cases/view-ai-model-usage\\.use-case\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/usage/ai-model-usage\\.ts$' },
    },
    {
      name: 'ai-in-house-rollback-status-only-from-settings',
      comment:
        "Only settings reads the in-house model's latest auto-rollbacks (G6e2; docs/design/domain/" +
        'platform-ai.md section 8, "Built in G6e2"): its module file and the in-house view use case.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/platform/ai/',
          '^src/modules/settings/settings\\.module\\.ts$',
          '^src/modules/settings/application/use-cases/view-ai-in-house\\.use-case\\.ts$',
        ],
      },
      to: { path: '^src/platform/ai/own-model/in-house-rollback-status\\.ts$' },
    },
    {
      name: 'no-ai-in-identity-payments-or-payouts',
      comment:
        'identity, payments and commission-payouts publish no AI tools and send nothing to a ' +
        'model (ADR-0019 R2): they import nothing from platform/ai.',
      severity: 'error',
      from: { path: '^src/modules/(?:identity|payments|commission-payouts)/' },
      to: { path: '^src/platform/ai/' },
    },
    {
      name: 'model-provider-sdks-only-in-platform-ai',
      comment: 'No provider SDK is imported outside platform/ai (ADR-0019 R7).',
      severity: 'error',
      from: { pathNot: '^src/platform/ai/' },
      to: { path: '(?:^|/)(?:@anthropic-ai|openai|@google/generative-ai|@aws-sdk/client-bedrock)' },
    },
    {
      name: 'module-public-api-only',
      comment: "A module may import another module only through that module's index.ts.",
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: [
          '^src/modules/$1/',
          '^src/modules/[^/]+/index\\.ts$',
          SELLER_ACCESS_CONTRACT_FILE,
          APPROVED_SELLER_ZONES_CONTRACT_FILE,
          AGENT_JOIN_CONTRACT_FILE,
          SIGN_UP_SOURCES_CONTRACT_FILE,
          SIGN_IN_SWITCHES_BINDING_FILE,
          SELLER_PURGE_MARK_BINDING_FILE,
          INVENTORY_ORDERING_PORT_FILE,
          CULTURE_DEMOTE_PORT_FILE,
          ASSISTANT_ADMIN_NOTICE_CONTRACT_FILE,
          SELLER_TAX_REGISTRATION_CONTRACT_FILE,
          OWNER_SECOND_FACTOR_CONTRACT_FILE,
          BUSINESS_RECHECK_CONTRACT_FILE,
          TAX_TOPICS_CONTRACT_FILE,
          OWN_TAX_STATUS_CONTRACT_FILE,
          COMMISSION_TAX_CONTRACT_FILE,
        ],
      },
    },
    {
      name: 'nothing-imports-dashboard',
      comment:
        "The dashboard module only composes other modules' public facades for the panels " +
        '(dashboards upgrade, ADR-0050): no module or platform file imports it, so it can never ' +
        'become a path between two modules. Only the module list registers it.',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: ['^src/modules/dashboard/', '^src/modules/index\\.ts$'],
      },
      to: { path: '^src/modules/dashboard/' },
    },
    {
      name: 'seller-access-contract-is-for-sellers',
      comment:
        "Only the sellers module imports identity's seller-access contract (sellerAccessOf, " +
        'listRegisteredSellers and notifyAccessReviewers): every other consumer of seller access would bypass the one ' +
        "may-sell contract that sellers owns (ADR-0022 decision 6). identity's index.ts does " +
        'not export the contract file.',
      severity: 'error',
      from: { pathNot: ['^src/modules/identity/', '^src/modules/sellers/'] },
      to: { path: SELLER_ACCESS_CONTRACT_FILE },
    },
    {
      name: 'inventory-ordering-port-is-for-ordering',
      comment:
        "inventory's ordering port (contracts/ordering-port.ts: reserve, releaseReservation, " +
        'releaseOwnReservation) is the only way to hold stock for a checkout, and only ordering ' +
        "calls it (inventory design 7.2). inventory's index.ts does not export it.",
      severity: 'error',
      from: { pathNot: ['^src/modules/inventory/', '^src/modules/ordering/'] },
      to: { path: '^src/modules/inventory/contracts/ordering-port\\.ts$' },
    },
    {
      name: 'culture-demote-port-is-for-catalog-adapter',
      comment:
        "Only sellers and catalog's infrastructure/sellers-culture-members.ts import sellers' " +
        'culture demotion port (cultureDemoteApprovals: every approval of a culture back to ' +
        'requested). It is not on the sellers facade and the sellers barrels do not export it, so ' +
        'no other path can mass-demote a culture (ADR-0048 security review N2).',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/sellers/',
          '^src/modules/catalog/infrastructure/sellers-culture-members\\.ts$',
        ],
      },
      to: { path: CULTURE_DEMOTE_PORT_FILE },
    },
    {
      name: 'assistant-admin-notice-contract-is-for-notifications',
      comment:
        "Only assistant and notifications import assistant's admin-notice contract " +
        '(contracts/admin-notice.contract.ts: the spend-cap event and the permission that reads ' +
        "its notice). It is not on assistant's index.ts: assistant imports notifications, so " +
        'this file breaks the cycle a subscriber would otherwise close (stage 0, B4).',
      severity: 'error',
      from: { pathNot: ['^src/modules/assistant/', '^src/modules/notifications/'] },
      to: { path: ASSISTANT_ADMIN_NOTICE_CONTRACT_FILE },
    },
    {
      name: 'approved-seller-zones-contract-is-for-certification',
      comment:
        "Only certification's application and infrastructure layers and its Nest module import " +
        "sellers' approved-seller-zones contract (APPROVED_SELLER_ZONES); certification reaches " +
        'it through a certification-owned port with an infrastructure adapter that imports the ' +
        'token. Its anonymous/system use-case pair answers every caller the same way and must ' +
        'stay out of every other path (sellers design 7.1a; Hassan L4). Decision basis: ADR-0033 ' +
        "(pending), restricted contract files, amends ADR-0008. sellers' index.ts does not " +
        'export the contract file.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/sellers/',
          '^src/modules/certification/(application|infrastructure)/',
          '^src/modules/certification/certification\\.module\\.ts$',
        ],
      },
      to: { path: APPROVED_SELLER_ZONES_CONTRACT_FILE },
    },
    {
      name: 'seller-tax-registration-contract-is-for-tax',
      comment:
        "Only sellers, tax's adapter and provider file, and reporting's adapter and provider file of " +
        "the seller's own registration warning import sellers' tax-registration contract " +
        '(SELLER_TAX_REGISTRATION: is this seller registered, and by which period). Every other ' +
        'module asks tax for a tax and never judges who is registered (ADR-0073 decision 2.1). ' +
        "sellers' barrels do not export it.",
      severity: 'error',
      from: {
        pathNot: [
          // Never through a barrel: a re-export would open the token to every module.
          '^src/modules/sellers/(?!(?:contracts/)?index\\.ts$)',
          '^src/modules/tax/infrastructure/sellers-registrations\\.ts$',
          '^src/modules/tax/infrastructure/tax-providers\\.ts$',
          '^src/modules/reporting/infrastructure/facade-registration-warning-sources\\.ts$',
          '^src/modules/reporting/infrastructure/registration-warning-providers\\.ts$',
          '\\.spec\\.ts$',
        ],
      },
      to: { path: SELLER_TAX_REGISTRATION_CONTRACT_FILE },
    },
    {
      name: 'seller-business-recheck-contract-is-for-payouts',
      comment:
        "Only sellers and the payout adapter of commission-payouts (with its provider file) import sellers's " +
        'answer whether the register confirms a business number ' +
        '(commission-payouts design 4.6). No barrel exports it and no controller reaches it.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/sellers/(?!(?:contracts/)?index\\.ts$)',
          ...PAYOUT_PREREQUISITE_READERS,
        ],
      },
      to: { path: BUSINESS_RECHECK_CONTRACT_FILE },
    },
    {
      name: 'seller-owner-second-factor-contract-is-for-payouts',
      comment:
        "Only identity and the payout adapter of commission-payouts (with its provider file) import identity's " +
        'answer whether the owner of a store has a second factor ' +
        '(commission-payouts design 4.6). No barrel exports it and no controller reaches it.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/identity/(?!(?:contracts/)?index\\.ts$)',
          ...PAYOUT_PREREQUISITE_READERS,
        ],
      },
      to: { path: OWNER_SECOND_FACTOR_CONTRACT_FILE },
    },
    {
      name: 'tax-is-only-for-its-callers',
      comment:
        'Only the listed modules import tax: ordering (checkout, delivery options, refunds), ' +
        "pricing and promotions (a seller's previews) and cart (the included tax, for display), and " +
        'the readers of the adviser topics, in their listed files only. ' +
        'Its use cases are not behind a permission, so a new caller is a decision with a security ' +
        'review (docs/design/domain/tax.md 5.2, condition a of H1; ADR-0073). The binding ' +
        'file of commission-payouts only gives tax its usual commission and calls nothing of tax (ADR-0077).',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: [
          '^src/modules/(tax|ordering|pricing|promotions|cart)/',
          '^src/modules/commission-payouts/usual-commission-binding\\.module\\.ts$',
          '^src/modules/index\\.ts$',
          ...TAX_TOPICS_READERS,
          ...OWN_TAX_STATUS_READERS,
          ...COMMISSION_TAX_READERS,
        ],
      },
      to: { path: '^src/modules/tax/' },
    },
    {
      name: 'own-tax-status-contract-is-for-its-readers',
      comment:
        "Only tax itself and the listed files import Mondapac's own tax status (OWN_TAX_STATUS_FACADE): " +
        'a new reader is a decision with a security review (ADR-0073 decision 6). Checkout reads it in ' +
        "`TaxAnswer`. tax's barrels do not export it.",
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/tax/(?!(?:contracts/)?index\\.ts$)',
          ...OWN_TAX_STATUS_READERS,
          '\\.spec\\.ts$',
        ],
      },
      to: { path: OWN_TAX_STATUS_CONTRACT_FILE },
    },
    {
      name: 'commission-tax-contract-is-for-the-ledger',
      comment:
        "Only tax itself and commission-payouts' adapter import the tax on Mondapac's commission " +
        '(COMMISSION_TAX_FACADE and its rule): the ledger is the one place that charges it ' +
        "(ADR-0073 decision 7). Checkout freezes `TaxAnswer.commission`. tax's barrels do not export it.",
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/tax/(?!(?:contracts/)?index\\.ts$)',
          ...COMMISSION_TAX_READERS,
          '\\.spec\\.ts$',
        ],
      },
      to: { path: COMMISSION_TAX_CONTRACT_FILE },
    },
    {
      name: 'tax-topics-contract-is-for-its-readers',
      comment:
        'Only tax itself and the listed files import the adviser topics (ADVISER_TOPICS_FACADE): a ' +
        'new reader decides what an answer of the tax adviser unlocks, which is a decision with a ' +
        "security review (ADR-0073 decision 4). tax's barrels do not export it.",
      severity: 'error',
      from: {
        pathNot: [
          // Never through a barrel: a re-export would open the token to every caller of tax.
          '^src/modules/tax/(?!(?:contracts/)?index\\.ts$)',
          ...TAX_TOPICS_READERS,
          '\\.spec\\.ts$',
        ],
      },
      to: { path: TAX_TOPICS_CONTRACT_FILE },
    },
    {
      name: 'agent-join-contract-is-for-agents-join-adapter',
      comment:
        "Only identity itself and agents' join adapter (and its provider file) import identity's " +
        'agent join facade (IDENTITY_AGENT_JOIN). Its accept opens an agent account from the ' +
        'invitation token alone; the join code is checked by agents before the call, so no other ' +
        'consumer may reach it (ADR-0045 decision 3; Hassan, agents B1 part 3b). Restricted ' +
        "contract file, as the approved-seller-zones one; identity's contracts index does not " +
        'export it.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/identity/',
          '^src/modules/agents/infrastructure/identity-agent-join\\.ts$',
          '^src/modules/agents/infrastructure/agents-providers\\.ts$',
        ],
      },
      to: { path: AGENT_JOIN_CONTRACT_FILE },
    },
    {
      name: 'sign-up-sources-contract-is-for-reporting-roll-up',
      comment:
        "Only identity itself and reporting's adapter of the daily roll-up of guest sign-ups (and " +
        "its module file) import identity's sign-up sources facade (IDENTITY_SIGN_UP_SOURCES): it " +
        'answers account ids with where each account was created, which must never feed a reward, ' +
        "a price or targeting (guest sign-up PR 1.2). identity's contracts index does not export it.",
      severity: 'error',
      from: {
        pathNot: [
          // Never through a barrel: a re-export would open the token to every module.
          '^src/modules/identity/(?!(?:contracts/)?index\\.ts$)',
          '^src/modules/reporting/infrastructure/facade-guest-sign-up-sources\\.ts$',
          '^src/modules/reporting/reporting\\.module\\.ts$',
        ],
      },
      to: { path: SIGN_UP_SOURCES_CONTRACT_FILE },
    },
    {
      name: 'sign-in-switches-binding-is-for-settings',
      comment:
        "Only identity itself and settings' binding module import identity's binding of the buyer " +
        'sign-in switches (IDENTITY_SIGN_IN_SWITCHES): whoever binds it decides which sign-in ' +
        "providers are open. identity's contracts index does not export it.",
      severity: 'error',
      from: {
        pathNot: [
          // Never through a barrel: a re-export would open the token to every module.
          '^src/modules/identity/(?!(?:contracts/)?index\\.ts$)',
          '^src/modules/settings/sign-in-switches-binding\\.module\\.ts$',
        ],
      },
      to: { path: SIGN_IN_SWITCHES_BINDING_FILE },
    },
    {
      name: 'seller-purge-mark-binding-is-for-sellers',
      comment:
        "Only identity itself and sellers' binding module import identity's binding of the purge mark " +
        '(IDENTITY_SELLER_PURGE_MARK): whoever binds it decides which sellers get no invitation and no ' +
        "further application. identity's contracts index does not export it.",
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/identity/(?!(?:contracts/)?index\\.ts$)',
          '^src/modules/sellers/seller-purge-mark-binding\\.module\\.ts$',
        ],
      },
      to: { path: SELLER_PURGE_MARK_BINDING_FILE },
    },
    {
      name: 'approved-seller-zones-use-cases-stay-in-sellers-reader',
      comment:
        'Inside sellers only the reader implementation and the Nest module import the ' +
        'approved-seller-zones use cases (the anonymous/system pair); a controller, job or ' +
        'subscriber of sellers must not reach them (Hassan L1). ADR-0033 (pending).',
      severity: 'error',
      from: {
        path: '^src/modules/sellers/',
        pathNot: [
          '^src/modules/sellers/presentation/approved-seller-zones\\.reader\\.ts$',
          '^src/modules/sellers/sellers\\.module\\.ts$',
          '^src/modules/sellers/application/use-cases/approved-seller-zones(-system)?\\.use-case\\.ts$',
          '\\.spec\\.ts$',
        ],
      },
      to: {
        path: '^src/modules/sellers/application/use-cases/approved-seller-zones(-system)?\\.use-case\\.ts$',
      },
    },
    {
      name: 'certification-surface-does-not-reach-reader-adapter',
      comment:
        "Certification's public surface (presentation, contracts and index.ts) must not import " +
        "its infrastructure, where the adapter of sellers' approved-seller-zones contract lives: " +
        'the token must not leak through a re-export or a controller. ADR-0033 (pending), ' +
        'restricted contract files, amends ADR-0008.',
      severity: 'error',
      from: {
        path: [
          '^src/modules/certification/(presentation|contracts)/',
          '^src/modules/certification/index\\.ts$',
        ],
      },
      to: { path: '^src/modules/certification/infrastructure/' },
    },
    {
      name: 'module-internals-are-private',
      comment: 'Code outside modules/ may import a module only through its index.ts.',
      severity: 'error',
      from: { pathNot: '^src/modules/' },
      to: { path: '^src/modules/[^/]+/', pathNot: '^src/modules/[^/]+/index\\.ts$' },
    },
    {
      name: 'domain-is-pure',
      comment:
        'domain/ holds pure business rules: it may import only its own domain/ and the ' +
        'shared kernel, @mondapac/platform-import and @mondapac/translation-kit. No NestJS, no Prisma, no I/O, no other layer.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/domain/' },
      // The kernel arrives through tsconfig.json's paths (positive fixture: domain/uses-kernel.ts).
      to: {
        pathNot: [
          '^src/modules/$1/domain/',
          'packages/shared-kernel/',
          // The shared CSV rules, framework free like the kernel (catalog design 14b).
          'packages/platform-import/',
          // The shared translation checks (language module phase 5), framework free as well.
          'packages/translation-kit/',
        ],
      },
    },
    {
      name: 'application-does-not-know-delivery',
      comment: 'application/ defines ports; it may not import infrastructure/ or presentation/.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/application/' },
      to: { path: '^src/modules/[^/]+/(infrastructure|presentation)/' },
    },
    {
      name: 'core-does-not-import-verticals',
      comment: 'Core (modules/, platform/) must not depend on any vertical (ADR-0001).',
      severity: 'error',
      from: { path: '^src/(modules|platform)/' },
      to: { path: '^src/verticals/' },
    },
    {
      name: 'prisma-only-in-infrastructure',
      comment:
        'The Prisma client is imported only from modules/<m>/infrastructure/ and ' +
        'platform/persistence/ (ADR-0004 decision 3).',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/[^/]+/infrastructure/',
          '^src/platform/persistence/',
          '^src/generated/',
        ],
      },
      to: { path: ['^src/generated/', 'node_modules/@prisma/'] },
    },
    {
      name: 'persistence-internals-are-private',
      comment:
        'PrismaService is the door to the database. Outside modules/<m>/infrastructure/ and ' +
        'platform/persistence/, code may import only PersistenceModule, DatabaseProbe and ' +
        'the error reducer of platform persistence design 12.3 (it imports no Prisma) from ' +
        'platform/persistence/, so a re-export cannot leak the client.',
      severity: 'error',
      from: {
        pathNot: ['^src/modules/[^/]+/infrastructure/', '^src/platform/persistence/'],
      },
      to: {
        path: '^src/platform/persistence/',
        pathNot:
          '^src/platform/persistence/(persistence\\.module|database-probe|database-error)\\.ts$',
      },
    },
    {
      // Platform persistence design 12.2, rule 2.
      name: 'persistence-root-is-private',
      comment:
        "A module's infrastructure/ imports nothing of platform/persistence/ but " +
        'prisma.service.ts and raw-reads/raw-read-port.ts (ADR-0030: the read-only port): never the base client (PrismaRoot), the guarded client, the ' +
        'unit store or the guard, so its only door to the database is tx(market).',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/infrastructure/' },
      to: {
        path: '^src/platform/persistence/',
        pathNot: '^src/platform/persistence/(prisma\\.service|raw-reads/raw-read-port)\\.ts$',
      },
    },
    {
      name: 'database-driver-only-in-infrastructure',
      comment: 'The PostgreSQL driver is used only by infrastructure/ and platform/persistence/.',
      severity: 'error',
      from: {
        pathNot: [
          '^src/modules/[^/]+/infrastructure/',
          '^src/platform/persistence/',
          '^src/generated/',
        ],
      },
      to: { path: 'node_modules/(pg|pg-[^/]+|@types/pg)/' },
    },
    {
      // ADR-0030, Ali's ruling C-e. The boundary script reaches the parser through
      // createRequire from apps/api, so the cruiser does not see that second importer.
      name: 'sql-parser-only-in-pg-parser',
      comment:
        'libpg-query is imported only by platform/persistence/raw-reads/pg-parser.ts (and, ' +
        'outside src, by scripts/check-prisma-boundaries.mjs through createRequire from apps/api).',
      severity: 'error',
      from: { pathNot: '^src/platform/persistence/raw-reads/pg-parser\\.ts$' },
      to: { path: '(^|/node_modules/)libpg-query(/|$)' },
    },
    {
      // File storage pilot F2: the storage port is the only way to objects.
      name: 'aws-s3-client-only-in-s3-adapters',
      comment:
        'The AWS S3 client is imported only by platform/storage/s3-object-store.ts, and by ' +
        'platform/audit/s3-anchor-store.ts for the outside copy of the audit chain, which has a ' +
        'bucket and credentials of its own: every other file reaches objects through the ' +
        'ObjectStore port.',
      severity: 'error',
      from: { pathNot: '^src/platform/(storage/s3-object-store|audit/s3-anchor-store)\\.ts$' },
      to: { path: '(^|/node_modules/)@aws-sdk/client-s3(/|$)' },
    },
    {
      // ADR-0054: Redis holds the rate-limit counts and nothing else (ADR-0018 decision 2).
      name: 'ioredis-only-in-rate-limit-redis',
      comment:
        'The Redis client is imported only by platform/rate-limit/rate-limit-redis.ts: Redis ' +
        'holds rate-limit counts only, never sessions, access or any other data.',
      severity: 'error',
      from: { pathNot: '^src/platform/rate-limit/rate-limit-redis\\.ts$' },
      to: { path: '(^|/node_modules/)ioredis(/|$)' },
    },
    {
      name: 'no-circular',
      comment: 'Circular dependencies hide coupling between files and modules.',
      severity: 'error',
      from: { pathNot: '^src/generated/' },
      to: { circular: true },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.spec\\.ts$' },
  },
};
