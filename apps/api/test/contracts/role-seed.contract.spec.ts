import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { canonicalJson, encodeAuditFields } from '@mondapac/shared-kernel';
import {
  SEED_APPLIED_OVERHEAD_BYTES,
  SEED_KEYS_BUDGET_BYTES,
  seedKeysCost,
} from '../../src/modules/identity/application/roles/role-seed-budget';
import { checkRoleSeedKeys } from '../../src/modules/identity/application/roles/role-seed-keys';
import { RoleSeedApplied, MAX_SEED_KEYS_PER_ROW } from '../../src/modules/identity/domain/audit';
import {
  checkRoleSeed,
  CheckedInRoleSeed,
} from '../../src/modules/identity/infrastructure/seed/checked-in-role-seed';
import type { RoleAddition } from '../../src/modules/identity/domain/role';
import { MAX_AUDIT_SIDE_BYTES } from '../../src/platform/audit/audit-writer';
import { MAX_PERMISSION_KEY_LENGTH } from '../../src/platform/authz';
import { PERMISSION_KEY_PATTERN } from '../../src/platform/authz/access-rule';
import { realPermissionRegistry } from '../support/permission-registry';
import { keysCosting, keysWithin } from '../support/seed-key-fixtures';

// The append-only snapshot of the role seed (identity slice 8a-1; Mohammad 2, Hassan M-1).
// `identity.role.seeded` names a default role's keys only by its seed version, so the keys of
// every version that ever shipped must stay resolvable: role-seed.snapshot.json holds one entry
// per `scope:seedCode@seedVersion` with its kind and sorted keys, and entries are only ever
// appended. When a seed file changes a role, raise its `seedVersion` and append the new entry
// as the failure prints it, together with its digest in PINNED below. Never edit or remove an
// entry or a pin: the pins make a changed or removed entry fail here, and any change to them
// shows in review.
//
// Also the byte budget of a seeded role's keys (role-seed-budget.ts; Ali's ruling on Mohammad's
// review): with both lists of a `seed-applied` row filled to the budget, or to 40 keys, the row
// fits the audit writer's 4 KB per side, and one byte over the budget is refused. "Removed" is a
// subset of a previous version that passed the same budget; if the budget formula changes, the
// older entries of the snapshot must be re-checked against it.

const SNAPSHOT = path.join(__dirname, 'role-seed.snapshot.json');

interface SnapshotEntry {
  /** `scope:seedCode@seedVersion`. */
  readonly entry: string;
  readonly kind: string;
  /** Sorted. */
  readonly permissionKeys: readonly string[];
  /** By key; only for a default seller role that has any (seller panel upgrade 0.3; R15). */
  readonly additions?: readonly RoleAddition[];
}

/** sha256 of each entry as written when it was appended (key order: entry, kind, keys, additions). */
const PINNED: readonly (readonly [string, string])[] = [
  [
    'platform:platform-administrator@1',
    '3e2f4e04cef985ac1a55acf6153772f8faa83f99849e230e9a1c2f3286b933dc',
  ],
  [
    'platform:onboarding-compliance@1',
    '885abe4944ed0c5d21988ded9c539478aa3b0150fc02edb298a03c20e0114645',
  ],
  [
    'platform:catalogue-moderator@1',
    'ea0fc147ed7c5d64d0b7d62774930191770fd782b51cb78e6fa9d7a407be67d1',
  ],
  [
    'platform:operations-support@1',
    '638d6d340ea216086b3c4d3460d0b2a00ca1d58b99d93a0b5922434c9256d702',
  ],
  ['platform:finance@1', '4967276856850ff7c2de9b677fe938712922e0bba9045880af09e23be1cd335d'],
  ['platform:viewer@1', '8529eb9b694c60ed7879e27105ae23ee9dff172e865cc0a01dddae14009df53f'],
  ['seller:seller-owner@1', '1160010ae76557449e8291c6fe316adf33687fd539eb6e7c8d2c2717141b27fd'],
  ['seller:store-manager@1', 'b1980d6c20c940e92c182d999d540f7c0a3879708be7a1cff2519a24aac5f6be'],
  ['seller:order-fulfilment@1', 'd3597f6dba059fcb84cb8df6da6c674166669b3055c5f347318776c19115b415'],
  ['seller:catalogue-stock@1', '1083a046a4c4e67ab9f50c79b637ef85f4c0e8a100910b74f5ba92c6313d6f57'],
  ['seller:customer-service@1', '0a8d79bee80e8e8a81f42f7a557b63be0b6b3907596d1a0ad3116efef70d1da2'],
  ['seller:bookkeeper@1', 'f06666c7b62e7192c4a7e8e50e42c9fa3667c3a34774d87eb1b3d6dcf8b1fd52'],
  [
    'platform:onboarding-compliance@2',
    'ac191a2f8d0a212f1d1999406817e86cab41617d1092a423eba1672e087af7a5',
  ],
  [
    'platform:catalogue-moderator@2',
    '47ee8bdbc5ea862063818cc7663efe7631b4bf913f8b56abb1e74271d22d3267',
  ],
  ['platform:viewer@2', '9999ab667e19eb83f2cb21adfdbe6d25e9be8ddf3ba59f4ec8045cdfcd1c9624'],
  [
    'platform:onboarding-compliance@3',
    'b31c2918f2f3f41708d6378dd8b5b2eaf9255ec4965753b9f3b455ce38c170a5',
  ],
  [
    'platform:catalogue-moderator@3',
    'b97a599d3c30e10164e823315bed5dccedaf162751c9371e3ec856dbe64c5d92',
  ],
  [
    'platform:operations-support@2',
    '46633d99b07522bc151e6267e46ec931da8b087ba5fc8df38bc3e4247e8c3e20',
  ],
  ['platform:finance@2', '2882643b9e6be34ee2884165f3e48f46341364e707176484f3f8a79855e210eb'],
  [
    'platform:onboarding-compliance@4',
    '1af633ca49fa20458b1673ddc84f744489b496618dbe35cabcdf28158f8872aa',
  ],
  ['seller:store-manager@2', 'f9128aa75bc5b4cf8f57cd9998be691dd3bf9335eb462ae45221e5e68c28cde1'],
  ['seller:catalogue-stock@2', '7d12fba91284c1d81f40920ae6b7baed41936cd7f5b64ca187a86d663bac87ac'],
  ['seller:customer-service@2', 'e2f54ecb07a1871755288e69800a11ee227172ccf480da62568d3b9b842d8527'],
  [
    'platform:catalogue-moderator@4',
    'bbe634cdc00cf6626128191f261525b8b1de7dd67e8d2d55db677ab444b99d15',
  ],
  ['platform:viewer@3', 'dc859afd259e5bea08579949d3042cef2af7d92cff034772785c81d706267a05'],
  [
    'platform:catalogue-moderator@5',
    '76aaa7bde33944698556acde8a45184a677683dd73e1d4ee5d2b80ef742f6181',
  ],
  ['platform:viewer@4', '2350fa2040a847bf491fa7300db06a0b63d52f03df20b278a33b96889a718a33'],
  ['platform:viewer@5', 'aca81b785f06260b347734836950520223f8f8121768d6dbfdc362dc89672c19'],
  ['platform:viewer@6', 'aaac57dddf2aca832d38f70aac647762d15288d13319445f56e4d5c46c063bdc'],
  ['platform:viewer@7', '5ca06c751e23dc2c8cd384a5b9ef97debaebbef1e6672d59d5ad80d565ef5c8e'],
  ['platform:viewer@8', '045bf30ee2a4b703a40724f2cd721db8b3ffbad1b79c71c69ca2fa045bbd4df4'],
  ['platform:viewer@9', 'e4e8f2b02071a652f8b37b4281448f28ce7625b5387bff4868002db0a81674c7'],
  ['seller:store-manager@3', '74b41b01345abc49cab71362fe22f65dea278495f1798e9e5ff2a04047f26e12'],
  ['seller:catalogue-stock@3', '8cf90436024b359f80ccb9be72a7f2a480c64881d6c307f15d8b5094eeb1aa60'],
  ['seller:store-manager@4', '1dd7a416b25b947523306703bbd3c0ee7fee84d84342175ef5a141b8561ec191'],
  ['seller:catalogue-stock@4', '76f2527e666a694b3ccac740e78de93726532b65f12e7a29911c1e45d8daee59'],
  [
    'platform:onboarding-compliance@5',
    '4023b4c0b2fead660710e179e2190ca8a76d0621c88932293b9c833dd546dac0',
  ],
  ['platform:viewer@10', '70ba0019ecc2e38cfa7aaf6504129472b7b89ee00814071878247d6ed55b68b0'],
  [
    'platform:certification-reviewer@1',
    'c53755422ef712b9665cb5916fb0fa43921f4df8f1a98dc3b10939c0f8fdcbc9',
  ],
  [
    'platform:onboarding-compliance@6',
    '3e948bf3120f7ef3490d3f328dcd15e812aed0bb101b7005f9e46b11fabe47d3',
  ],
  [
    'platform:certification-reviewer@2',
    '6a6bf309ae88e3327c9da8e4e76f47da656ff1df3ffff581199462d637b770ec',
  ],
  [
    'platform:onboarding-compliance@7',
    '7b907740bc9ed5d1f0bde0b71df384be916bf1da3614fd7953db533c548b1868',
  ],
  [
    'platform:catalogue-moderator@6',
    '86633175365c6fcb19e180ac062994cf647dae34af2fec4aadb54f1dc8718910',
  ],
  [
    'platform:operations-support@3',
    '148b62b870c79eaa1e65539e48a76bd59f9e6c83dafa95c4e84ae340639b413c',
  ],
  ['platform:finance@3', '6e38187d3dc4e7eb85d38dd368c24895a3894dd896d389834a95df8cbc165c8b'],
  ['platform:viewer@11', '8a49ee934f3f3e817970663fa8d44f90c3427295c4ffef98fe1a104669eb7f1b'],
  [
    'platform:certification-reviewer@3',
    '23ad1252a41636a685a467836527af4237972729f5778710dbbed877eca37c33',
  ],
  [
    'platform:catalogue-moderator@7',
    '6cdefacc18465529aa59996ca2cdefdd781e486ca5fbaf8232b5096cce2d164a',
  ],
  ['platform:viewer@12', 'b61f6f769262b15cc86c1cc809354d8932c1401749075e1bd2e2bb8504ed3ccf'],
  [
    'platform:catalogue-moderator@8',
    '2f3ccce2fff21942dd30707d6f77e84bca13b9c0841b1754da42988ff1f365c3',
  ],
  [
    'platform:certification-reviewer@4',
    '9afc4b1c28d9855c6dab6ca7e9521ae05a6f62b9363051bbae53d4e03a213d74',
  ],
  ['platform:viewer@13', 'f2770e828e038aca9fec2dafa82a93b6f75c3de48fcdce583fdf576f9e753e4a'],
  ['platform:viewer@14', '58a23d8d534b563a2b8ef7c7eabaaa7754e7700ef84d52d167b68558de36e3d7'],
  ['platform:viewer@15', '5c13bfddda48ce2400a10b058da61e5793fddefdf21d2844359db27c41643ac3'],
  ['platform:viewer@16', 'd336ac7b5ed4633749caae7f0e28e1e3b8b35b56a4ea2a5c225bef302b02e294'],
  ['platform:viewer@17', '197c30b6923fe8d106abf23e8564579e0a92bb3f20d17fe84c334b2139aa8d47'],
  ['platform:viewer@18', '082b28d7f94d96d82bfa212a5bbbd6f62cb55465435fd9389c584f0f3c091060'],
  ['platform:viewer@19', '8d5963f79711e4294384f2b4cd861209a11c9b509152da8d8e9f322d1aa8e633'],
  ['platform:viewer@20', '88b28589c18248bcf407598f575b0be3757044c40b8e480b0e763aa359e1fae0'],
  ['platform:viewer@21', 'cbb0cbedd2226d974b939d514cb7b9ac1a219425e6ce1fa08ffe69fee70083f2'],
  ['platform:viewer@22', '1df2b69783121362fb070df2ee4f3d2bd22794b285bb93e8988b54082700ba6b'],
  ['platform:viewer@23', 'cc88269f1577e00b6652a657c0d7f351c9c9f0658267c7eb0225e96cfb1597a4'],
  [
    'platform:catalogue-moderator@9',
    '89204ff35c555d0826d9b042b6c2af71d449987e2df5e4fdbc7f03f7ecd5120b',
  ],
  [
    'platform:catalogue-moderator@10',
    '9903ab9e449425145c4a53f47b1b97e2a24cb70b1690a08a4ba3bbe3e0c920d8',
  ],
  [
    'platform:catalogue-moderator@11',
    '4ccab1de0bc348bdb96f477f3a706352cf1a70dc8af1aa9213752db3ae338a95',
  ],
  ['platform:viewer@24', '9928e2298c660546d2ecb26b76f5540b6fd2838c29d8b2cf2ef26ccfe40382cb'],
  [
    'platform:catalogue-moderator@12',
    '59e7644519eccbb45718cb853a659863f507b6758fae8741aecb1000e19531eb',
  ],
  [
    'platform:operations-support@4',
    'c0b3c5aeaa479f07d257e3f215f5e4b017729f0f161d42388466ca0f6f5340be',
  ],
  ['platform:viewer@25', '31fb763816b32d1d3df87568ee47079e9ac56f37428cacd157e4bede9110a2f2'],
  [
    'platform:catalogue-moderator@13',
    'c1f2030e051733a2440571736fa143aba173bdad87127743c92fe8a178fdd250',
  ],
  [
    'platform:operations-support@5',
    '7e30489b4fa8ad1b7c3c3a299df0a371c8e9574e3fd42207a99cffdaa10b38c4',
  ],
  ['platform:viewer@26', '4ff3dbc052b2f9251399b95549e13f5c8743cbc17b737a1bcee7d97133a2957d'],
  [
    'platform:catalogue-moderator@14',
    'a61a4fa59d108e4384201e4a75badcaa37fcd15c6f963d1fdf9a9b5e2c9b67e5',
  ],
  ['platform:viewer@27', '2605df4641e481240515f44f034c67bdee1e36c9ab022043cfe9013d63c73a61'],
  ['platform:viewer@28', '9769e8dec88b7437de08ae46e3e7de664f83f54333ade42d4bfcb8424f183d78'],
  ['platform:viewer@29', 'fcacb2aa32d2164396a4373fc12bff47a6399485cb7faec5a1c39d5413957665'],
  [
    'platform:onboarding-compliance@8',
    'dee1c4f6421f2a4bd33f57a37694cc4db919439383ba87f87e1bdb019c055c27',
  ],
  // Variants V6: `catalog.variant.view` for the read-only Catalogue > Variants page.
  [
    'platform:catalogue-moderator@15',
    '0f657895bae68d56ebe4829e989c0c9644a5894c5ee8b28c07e1aa8178f9af7f',
  ],
  [
    'platform:operations-support@6',
    '7c437c556779e4db9da0c3eff3e477c34b4cc2950213c69b6fbe266a4372ddad',
  ],
  ['platform:viewer@30', '5dcf8913a4716772448865f80df795a683e163f9fa11b83abda8596b39cd5439'],
  ['platform:viewer@31', '62bb9f70d77494aed67bf97f628381ab03838d03c9fc65c3ab06387d922436f6'],
  ['seller:store-manager@5', 'e0c92df586baef19607aa65dd0841e35d880e419e30940a2e3c35c0d51b95240'],
  ['platform:viewer@32', '21141b67d79bdd40e040e042c2df267c7a2e0d1b365fc3fc267d417d76eb1d16'],
  [
    'platform:onboarding-compliance@9',
    '53332077c6c0f2f2507e1de1a04ea3db649c3ab2fac1285a944e8e6ce013ea7c',
  ],
  [
    'platform:catalogue-moderator@16',
    '326a7cf63b0dceffbf3376d6733406afc6e8d7d537a4944b9a0721bce4efc32a',
  ],
  ['seller:store-manager@6', 'c5473749bfccf7c721851556d35e8f2db5e5c1e173d3a404021a755757d85201'],
  ['platform:viewer@33', '8befd3f202f3e62e18c992b0e4bf1169d16784666926c6bfe2194b4d1564e9da'],
  // Variants V7: `catalog.variant-request.review` to decide a seller's request for a new variant.
  [
    'platform:catalogue-moderator@17',
    'ceadd4c139d00bd61bb200c6e09c51cd353a7f20000086ad043253edf3a1319b',
  ],
  ['platform:viewer@34', 'ee4654a1910274781a530eb715154081e6c31a1923772463aa933cb99f1219fa'],
  ['platform:viewer@35', '98a877f69706e2e78e2d9fc3878bc64c014b63c61b444511d918a27525e329b5'],
  // Carrier progress on the admin Shipments list: `shipping.carrier-delivery.view`.
  ['platform:viewer@36', 'a416c092aa64f4ac5bd53abc648891a9a2e8e8fce6f0f1bb29a493c01bcec261'],
  // Risk-based Offer approval: the Offer review policy settings, `settings.offer-review.view`.
  ['platform:viewer@37', '54c4572c9df56fc73beb92dfc18a8a96b7a7d83aea90b13b8a13c2405e0454b5'],
  // Dashboards v2 phase 2: the Market's monthly revenue target, `settings.monthly-revenue-target.view`.
  ['platform:viewer@38', 'f4311a521f0e9bb7d5c440ac3309734c8445d2d15ace8a1e90ae07c8e4245a28'],
  // AI Gateway G4a: the Market's AI caps and emergency stop, `settings.ai-gateway.view`.
  ['platform:viewer@39', '872e2e2cdbef87950c4cee2e6ebfc3e03b9defb385a35f52004a7c08a084b61b'],
  // BUG-026: Order Fulfilment gets the unprotected seller order keys; Bookkeeper reads earnings
  // and orders.
  ['seller:order-fulfilment@2', '3962702ba2c1bd2fa82f5aa0860e2a5b885e75d6fba9c077e4d027ef6cf883dc'],
  ['seller:bookkeeper@2', 'd3bd2d01274f4d84c954a351679ca9f9827c23831d02feefbc9e9433be4f2911'],
  // Seller accept flow phase 2: the Order acceptance settings, `settings.order-acceptance.view`.
  ['platform:viewer@40', 'cb1557f06c429c2c6b9695297e11debdc891181400339dc2581c413dae276046'],
  // Language module phase 3 (ADR-0057): the Market's buyer languages, `languages.language.view`.
  ['platform:viewer@41', '61aca5e023d3b385dfa8a6d3f90ba2beeacf157259bb71b333f1e3e06e19dd61'], // Seller assistant phase 0: `assistant.seller-assistant.use` for Store Manager and Catalogue & Stock.
  ['seller:store-manager@7', 'b2715dca8b849567c73a6c6b017c132fe719d352c378ecc608fd16e97568ab98'],
  ['seller:catalogue-stock@5', 'be8ac975ce13364689c1b298d53a78c841d8daa8601c0e83ec10f76d86c7d56b'],
  // Seller panel upgrade 0.3 (R15): the daily work of each role, as additions the owner confirms.
  ['seller:store-manager@8', 'c459c108549e619d2f8eb16fa8e5775168e3222011dbafacb82cfcbace9f3061'],
  ['seller:catalogue-stock@6', 'd49631b4be28219c1268b8c2e38486c39eaf99f468de5987b5fcb2e2d9b029e7'],
  ['seller:customer-service@3', '2606d1dfdf4751861bab66fa99d223c14141fab857e8a630c4f9686dd2ff55b6'],
  ['seller:bookkeeper@3', 'db9b8f39d6aef728ba692b0137eec85abdacd3e7f6181460a5be070a1ac57bef'],
  // Store hours (ADR-0064): the hours and status keys, as team access revision 2.
  ['seller:store-manager@9', '7f2bb6a6235bd36b44f9368ae6ed7d1435fc23063f95768658ee6208345e1df9'],
  ['seller:order-fulfilment@3', '2c41634a45138367621ee6b3b01e1a4d394aabd0dc87291863ca12e791f6b759'],
  // Seller sign-up PR 2.4b: what the seller agreed to, on the review page.
  [
    'platform:onboarding-compliance@10',
    'fd0a2899fd09d88b918dbaf30f0382745b2dd7723221938e811249f97cb9ced4',
  ],
];

/**
 * R15: the keys members of existing stores already hold. A default seller role is one row for every
 * store, so its `permissionKeys` never gain a key after this version: a new key is an addition.
 */
const FROZEN_SELLER_ROLES = [
  'seller:store-manager@7',
  'seller:order-fulfilment@2',
  'seller:catalogue-stock@5',
  'seller:customer-service@2',
  'seller:bookkeeper@2',
];

/**
 * The entries that released each team access revision. Owners confirm a revision once, so its keys
 * are closed: a later addition takes the next number and lists its entries here.
 */
const TEAM_ACCESS_RELEASES: readonly (readonly [number, readonly string[]])[] = [
  [
    1,
    [
      'seller:store-manager@8',
      'seller:catalogue-stock@6',
      'seller:customer-service@3',
      'seller:bookkeeper@3',
    ],
  ],
  [2, ['seller:store-manager@9', 'seller:order-fulfilment@3']],
];

const ENTRY = /^(platform|seller):([a-z][a-z0-9-]*)@([1-9][0-9]*)$/;

const digestOf = (entry: SnapshotEntry): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        entry: entry.entry,
        kind: entry.kind,
        permissionKeys: entry.permissionKeys,
        // Absent (and so left out) in every entry without additions.
        additions: entry.additions,
      }),
    )
    .digest('hex');

const CHECKED_IN = new CheckedInRoleSeed().roles();
const VIEWER = CHECKED_IN.find((role) => role.seedCode === 'viewer')!;

const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as SnapshotEntry[];

/** The snapshot entry of the current seed's role. */
function currentEntries(): SnapshotEntry[] {
  return new CheckedInRoleSeed().roles().map((role) => ({
    entry: `${role.scope}:${role.seedCode}@${role.seedVersion}`,
    kind: role.kind,
    permissionKeys: [...role.permissionKeys].sort(),
    ...(role.additions === undefined
      ? {}
      : { additions: [...role.additions].sort((a, b) => (a.key < b.key ? -1 : 1)) }),
  }));
}

describe('the append-only role seed snapshot (slice 8a-1; Mohammad 2, Hassan M-1)', () => {
  it('holds well-formed, distinct entries with sorted keys', () => {
    const names = snapshot.map((e) => e.entry);
    expect(names.filter((name) => !ENTRY.test(name))).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of snapshot) {
      expect([entry.entry, entry.permissionKeys]).toEqual([
        entry.entry,
        [...new Set(entry.permissionKeys)].sort(),
      ]);
    }
  });

  it('keeps every pinned entry, unchanged and in order: entries are only appended', () => {
    expect(snapshot.length).toBeGreaterThanOrEqual(PINNED.length);
    expect(snapshot.slice(0, PINNED.length).map((entry) => [entry.entry, digestOf(entry)])).toEqual(
      PINNED.map(([entry, digest]) => [entry, digest]),
    );
    // Every entry is pinned: an appended entry adds its pin in the same change.
    expect(snapshot.map((entry) => [entry.entry, digestOf(entry)])).toEqual(
      PINNED.map(([entry, digest]) => [entry, digest]),
    );
  });

  it('keeps each role versions 1 to n, with no gap', () => {
    const versions = new Map<string, number[]>();
    for (const { entry } of snapshot) {
      const [, scope, code, version] = ENTRY.exec(entry)!;
      const role = `${scope}:${code}`;
      versions.set(role, [...(versions.get(role) ?? []), Number(version)]);
    }
    for (const [role, list] of versions) {
      expect([role, list]).toEqual([role, list.map((_, n) => n + 1)]);
    }
  });

  it("matches the current seed: each role's entry at its version, and no version goes down", () => {
    const byName = new Map(snapshot.map((e) => [e.entry, e]));
    const latest = new Map<string, number>();
    for (const { entry } of snapshot) {
      const [, scope, code, version] = ENTRY.exec(entry)!;
      const role = `${scope}:${code}`;
      latest.set(role, Math.max(latest.get(role) ?? 0, Number(version)));
    }
    for (const current of currentEntries()) {
      // Missing: append this entry (raise the version if the role changed).
      expect(byName.get(current.entry)).toEqual(current);
      const [, scope, code, version] = ENTRY.exec(current.entry)!;
      expect([current.entry, Number(version)]).toEqual([
        current.entry,
        latest.get(`${scope}:${code}`),
      ]);
    }
  });
});

describe('a key added to a default seller role waits for the owner (seller panel upgrade 0.3; R15)', () => {
  const entryOf = (name: string) => snapshot.find((entry) => entry.entry === name)!;
  const sellerDefaults = CHECKED_IN.filter((r) => r.scope === 'seller' && r.kind === 'default');

  it.each(FROZEN_SELLER_ROLES)('%s: no later version gives its members a key at once', (name) => {
    const role = sellerDefaults.find((r) => name.startsWith(`seller:${r.seedCode}@`))!;
    const held = entryOf(name).permissionKeys;
    expect(role.permissionKeys.filter((key) => !held.includes(key))).toEqual([]);
  });

  it('every default seller role is frozen above', () => {
    expect(FROZEN_SELLER_ROLES.map((name) => name.split('@')[0]).sort()).toEqual(
      sellerDefaults.map((role) => `seller:${role.seedCode}`).sort(),
    );
  });

  it('a released revision never gains a key: an owner who confirmed it read them all', () => {
    const released = new Map(TEAM_ACCESS_RELEASES);
    expect([...released.keys()]).toEqual(TEAM_ACCESS_RELEASES.map((_, n) => n + 1));
    for (const role of sellerDefaults) {
      for (const { key, revision } of role.additions ?? []) {
        const introduced = (released.get(revision) ?? [])
          .filter((name) => name.startsWith(`seller:${role.seedCode}@`))
          .flatMap((name) => entryOf(name).additions ?? [])
          .some((addition) => addition.key === key && addition.revision === revision);
        expect([role.seedCode, key, revision, introduced]).toEqual([
          role.seedCode,
          key,
          revision,
          true,
        ]);
      }
    }
  });

  it('offers exactly the keys of design section 8, and nothing that stays with the owner', () => {
    const offered = Object.fromEntries(
      sellerDefaults.map((r) => [r.seedCode, (r.additions ?? []).map((a) => a.key).sort()]),
    );
    expect(offered).toEqual({
      'store-manager': [
        'customers.seller-customers.view',
        'inventory.stock.edit',
        'inventory.stock.view',
        'ordering.seller-order.confirm-pickup',
        'ordering.seller-order.mark-delivered',
        'ordering.seller-order.mark-ready',
        'ordering.seller-order.note',
        'ordering.seller-order.view',
        'pricing.price.edit',
        'pricing.price.view',
        'promotions.own-promotion.manage',
        'reviews.seller.reply',
        'reviews.seller.report',
        'reviews.seller.view',
        'sellers.store-hours.manage',
        'sellers.store-hours.view',
        'sellers.store-profile.edit',
        'sellers.store-profile.view',
        'sellers.store-status.manage',
      ],
      'order-fulfilment': ['sellers.store-hours.view', 'sellers.store-status.manage'],
      'catalogue-stock': [
        'inventory.stock.edit',
        'inventory.stock.view',
        'pricing.price.edit',
        'pricing.price.view',
      ],
      'customer-service': [
        'customers.seller-customers.view',
        'ordering.seller-order.note',
        'ordering.seller-order.view',
        'reviews.seller.reply',
        'reviews.seller.report',
        'reviews.seller.view',
      ],
      bookkeeper: ['reporting.seller-report.export'],
    });
    const registry = realPermissionRegistry();
    for (const role of sellerDefaults) {
      const keys = [...role.permissionKeys, ...(offered[role.seedCode] ?? [])];
      // R14: declining an order refunds the buyer; Cost and the customer export are given one by one.
      for (const key of [
        'ordering.seller-order.mark-unavailable',
        'pricing.cost.view',
        'customers.seller-customers.export',
      ]) {
        expect(registry.get(key)).toBeDefined();
        expect(keys).not.toContain(key);
      }
      expect(keys.filter((key) => registry.get(key)?.protected !== false)).toEqual([]);
    }
  });

  it('refuses a protected, unknown, platform or repeated addition, and one on another kind of role', () => {
    const registry = realPermissionRegistry();
    const withAdditions = (seedCode: string, additions: readonly RoleAddition[]) =>
      CHECKED_IN.map((role) => (role.seedCode === seedCode ? { ...role, additions } : role));
    const problem = (name: string) => expect.objectContaining({ problem: name }) as Error;
    const check = (seedCode: string, key: string) => () =>
      checkRoleSeedKeys(withAdditions(seedCode, [{ key, revision: 1 }]), registry);
    expect(check('store-manager', 'ordering.seller-order.mark-unavailable')).toThrow(
      problem('protected-key'),
    );
    expect(check('store-manager', 'ordering.seller-order.nope')).toThrow(problem('unknown-key'));
    expect(check('store-manager', 'identity.seller-access.view')).toThrow(problem('wrong-scope'));
    expect(check('viewer', 'identity.seller-access.view')).toThrow(problem('additions-scope'));
    expect(check('seller-owner', 'inventory.stock.view')).toThrow(problem('additions-scope'));
    expect(() =>
      checkRoleSeed(
        withAdditions('store-manager', [{ key: 'catalog.own-product.view', revision: 1 }]),
      ),
    ).toThrow(/store-manager/);
    expect(() =>
      checkRoleSeed(withAdditions('store-manager', [{ key: 'inventory.stock.view', revision: 0 }])),
    ).toThrow(/revision/);
  });
});

describe('the byte budget of a seeded role fits the audit writer (Ali on Mohammad, Hassan L-1)', () => {
  /** The canonical JSON bytes of a `seed-applied` after, through the writer's own encoding. */
  function bytesOf(addedKeys: string[], removedKeys: string[]): number {
    const encoded = encodeAuditFields(
      RoleSeedApplied.after,
      // The column is a PostgreSQL integer: its largest value is the longest version.
      { seedVersion: 2_147_483_647, addedKeys, removedKeys },
      { isKnownPermissionKey: () => true },
    );
    if (!encoded.ok) throw new Error(`does not encode: ${encoded.error.problem}`);
    const text = canonicalJson(encoded.value);
    if (!text.ok) throw new Error('no canonical JSON');
    return Buffer.byteLength(text.value, 'utf8');
  }

  it('measures the overhead from the encoder and splits the rest in two', () => {
    expect(SEED_APPLIED_OVERHEAD_BYTES).toBe(bytesOf([], []));
    expect(SEED_KEYS_BUDGET_BYTES).toBe(
      Math.floor((MAX_AUDIT_SIDE_BYTES - SEED_APPLIED_OVERHEAD_BYTES) / 2),
    );
  });

  it('both lists filled to the exact byte budget fit 4 KB', () => {
    const added = keysCosting(SEED_KEYS_BUDGET_BYTES, 'a');
    const removed = keysCosting(SEED_KEYS_BUDGET_BYTES, 'r');
    expect([seedKeysCost(added), seedKeysCost(removed)]).toEqual([
      SEED_KEYS_BUDGET_BYTES,
      SEED_KEYS_BUDGET_BYTES,
    ]);
    expect(Math.max(...added.map((k) => k.length))).toBe(MAX_PERMISSION_KEY_LENGTH);
    for (const key of [...added, ...removed]) expect(key).toMatch(PERMISSION_KEY_PATTERN);
    expect(() =>
      checkRoleSeed([
        ...CHECKED_IN.filter((r) => r !== VIEWER),
        { ...VIEWER, permissionKeys: added },
      ]),
    ).not.toThrow();

    expect(bytesOf(added, removed)).toBeLessThanOrEqual(MAX_AUDIT_SIDE_BYTES);
  });

  it('both lists filled to 40 keys, as long as the budget allows, fit 4 KB', () => {
    const added = keysWithin(SEED_KEYS_BUDGET_BYTES, MAX_SEED_KEYS_PER_ROW, 'a');
    const removed = keysWithin(SEED_KEYS_BUDGET_BYTES, MAX_SEED_KEYS_PER_ROW, 'r');
    expect([added.length, seedKeysCost(added) <= SEED_KEYS_BUDGET_BYTES]).toEqual([
      MAX_SEED_KEYS_PER_ROW,
      true,
    ]);

    expect(bytesOf(added, removed)).toBeLessThanOrEqual(MAX_AUDIT_SIDE_BYTES);
  });

  it('refuses one byte over the budget at boot: checkRoleSeed and checkRoleSeedKeys', () => {
    const over = keysCosting(SEED_KEYS_BUDGET_BYTES + 1, 'a');
    expect(seedKeysCost(over)).toBe(SEED_KEYS_BUDGET_BYTES + 1);
    const roles = [...CHECKED_IN.filter((r) => r !== VIEWER), { ...VIEWER, permissionKeys: over }];

    expect(() => checkRoleSeed(roles)).toThrow(/keys-too-large/);
    expect(() => checkRoleSeedKeys(roles, realPermissionRegistry())).toThrow(
      expect.objectContaining({ problem: 'keys-too-large', seedCode: 'viewer' }) as Error,
    );
  });

  it('every key the registry declares is within the stored column limit of 128', () => {
    expect(MAX_PERMISSION_KEY_LENGTH).toBe(128);
    for (const declaration of realPermissionRegistry().list()) {
      expect(declaration.key.length).toBeLessThanOrEqual(MAX_PERMISSION_KEY_LENGTH);
    }
  });
});
