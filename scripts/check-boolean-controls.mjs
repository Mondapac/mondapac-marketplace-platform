// Toggle rule guard (docs/design/boolean-controls.md). Run by `pnpm boundaries`, so by
// `pnpm verify` and CI, for new work as well as today's: an on/off state is a Switch, never a
// checkbox. It fails when
//   1. a checkbox is given role="switch" (it looks like a box and reads as a switch), or
//   2. SettingCheckbox (a checkbox with On/Off words) is used in a file not listed below.
// The lists hold files that are not converted yet; conversion PRs only remove names from them
// (a listed file that no longer needs its exception also fails). Never add a name: use
// SettingSwitch or SwitchRow. A real choice from a list uses CheckboxRow or a plain checkbox.
//
// Usage: node scripts/check-boolean-controls.mjs [repo-root]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SETTING_CHECKBOX_STILL_ALLOWED = [
  'apps/admin/src/account-deletion/settings-panel.tsx',
  'apps/admin/src/appearance/appearance-panel.tsx',
  'apps/admin/src/delivery-settings/delivery-settings-panel.tsx',
  'apps/admin/src/order-acceptance/order-acceptance-panel.tsx',
  'apps/admin/src/promotions-settings/promotions-settings-panel.tsx',
  'apps/admin/src/reviews-settings/reviews-settings-panel.tsx',
  'apps/admin/src/roles/role-editor.tsx',
  'apps/admin/src/settings/assistant-settings-panel.tsx',
  'apps/admin/src/settings/seller-assistant-settings-panel.tsx',
  'apps/admin/src/social-media/social-media-panel.tsx',
  'apps/seller/src/certificates/certificate-form.tsx',
];
// The component itself, its export and its own test always may name it.
const SETTING_CHECKBOX_HOME = [
  'packages/ui/src/index.ts',
  'packages/ui/src/settings/setting-row.tsx',
  'packages/ui/src/settings/settings.spec.tsx',
];
const CHECKBOX_SWITCH_STILL_ALLOWED = ['apps/seller/src/catalog/variants-table.tsx'];

const DIRS = ['apps/admin/src', 'apps/seller/src', 'apps/agent/src', 'packages/ui/src'];
const SKIP = new Set(['node_modules', '.next', 'dist', 'coverage']);
const CHECKBOX_SWITCH =
  /<input\b[^>]*?\btype=["']checkbox["'][^>]*?\brole=["']switch["']|<input\b[^>]*?\brole=["']switch["'][^>]*?\btype=["']checkbox["']/s;

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

export function check(root) {
  const problems = [];
  const seen = new Map();
  for (const dir of DIRS) {
    const full = path.join(root, dir);
    if (!existsSync(full)) continue;
    for (const file of walk(full, [])) {
      const rel = path.relative(root, file).split(path.sep).join('/');
      const text = readFileSync(file, 'utf8');
      seen.set(rel, {
        checkboxSwitch: CHECKBOX_SWITCH.test(text),
        settingCheckbox: text.includes('SettingCheckbox'),
      });
    }
  }
  for (const [rel, found] of seen) {
    if (found.checkboxSwitch && !CHECKBOX_SWITCH_STILL_ALLOWED.includes(rel)) {
      problems.push(`${rel}: a checkbox with role="switch"; use Switch or SwitchRow`);
    }
    if (
      found.settingCheckbox &&
      !SETTING_CHECKBOX_STILL_ALLOWED.includes(rel) &&
      !SETTING_CHECKBOX_HOME.includes(rel)
    ) {
      problems.push(`${rel}: SettingCheckbox for an on/off state; use SettingSwitch`);
    }
  }
  for (const rel of SETTING_CHECKBOX_STILL_ALLOWED) {
    if (!seen.get(rel)?.settingCheckbox) {
      problems.push(`${rel}: no longer uses SettingCheckbox; remove it from the guard list`);
    }
  }
  for (const rel of CHECKBOX_SWITCH_STILL_ALLOWED) {
    if (!seen.get(rel)?.checkboxSwitch) {
      problems.push(
        `${rel}: no checkbox with role="switch" any more; remove it from the guard list`,
      );
    }
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(process.argv[2] ?? '.');
  const problems = check(root);
  if (problems.length > 0) {
    console.error(
      `Toggle rule (docs/design/boolean-controls.md) broken:\n- ${problems.join('\n- ')}`,
    );
    process.exit(1);
  }
  console.log('Toggle rule: ok');
}
