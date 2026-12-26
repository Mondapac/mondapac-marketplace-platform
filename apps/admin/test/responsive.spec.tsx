// @vitest-environment node
// This is a source check only; the layout evidence is the screenshots in frontend/orphaned-sellers.
// The responsive standard of the admin panel: a source check that no table can widen the page,
// and that the buttons and links of the sellers-without-an-owner page are 48px tall (min-h-12).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === '.next' ? [] : sourceFiles(path);
    }
    return path.endsWith('.tsx') && !path.endsWith('.spec.tsx') ? [path] : [];
  });
}

const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

describe('admin tables', () => {
  it('sit inside a scroll container, so a wide table never widens the page', () => {
    const roots = [join(__dirname, '../src'), join(__dirname, '../app')];
    const offenders = roots.flatMap(sourceFiles).filter((file) => {
      const text = readFileSync(file, 'utf8');
      return text.includes('<table') && !text.includes('overflow-x-auto');
    });
    expect(offenders).toEqual([]);
  });
});

describe('sellers without an owner', () => {
  const files = [
    'app/(shell)/sellers/without-owner/page.tsx',
    'src/sellers/orphaned-list.tsx',
    'src/sellers/orphaned-table.tsx',
    'src/sellers/invite-owner-dialog.tsx',
  ];

  it('keeps the table in its own scroll box and uses no fixed pixel width', () => {
    const table = read('src/sellers/orphaned-table.tsx');
    expect(table).toContain('overflow-x-auto');
    expect(table).toContain('CARD_TABLE.table');
    for (const file of files) {
      expect(read(file), file).not.toMatch(/\bw-\[\d+px\]|\bmin-w-\[\d+px\]|width:\s*\d+px/);
    }
  });

  it('gives every button and link a 48px touch target', () => {
    // The shared Button is 48px high (--mp-size-control); a text link needs min-h-12 itself.
    for (const file of files) {
      const text = read(file);
      for (const link of text.match(/<a\b[^>]*>/gs) ?? []) {
        expect(link, `${file}: ${link}`).toContain('min-h-12');
      }
    }
    // The Queues menu (button and rows) is at least one control high (48px on a phone).
    const menu = readFileSync(
      join(__dirname, '../../../packages/ui/src/overlay/link-menu.tsx'),
      'utf8',
    );
    expect(menu.match(/(?<!min-)h-\(--mp-size-control\)/g)).toHaveLength(1);
    expect(menu.match(/min-h-\(--mp-size-control\)/g)).toHaveLength(1);
    for (const file of ['src/sellers/orphaned-table.tsx', 'src/sellers/invite-owner-dialog.tsx']) {
      for (const button of read(file).match(/<Button\b[^>]*>/gs) ?? []) {
        expect(button, `${file}: ${button}`).toContain('min-h-12');
      }
    }
  });

  it('puts the dialog actions on shared Dialog, which stacks them on phones', () => {
    expect(read('src/sellers/invite-owner-dialog.tsx')).toContain('<Dialog');
    const dialog = readFileSync(
      join(__dirname, '../../../packages/ui/src/overlay/dialog.tsx'),
      'utf8',
    );
    expect(dialog).toContain('flex-col-reverse');
  });
});

describe('settings navigation', () => {
  const shell = read('src/server/settings-shell.tsx');

  it('keeps the pin star in the top bar of every settings page, never beside the title', () => {
    expect(shell).not.toContain('pinInPage');
    expect(read('src/server/admin-shell.tsx')).not.toContain('pinInPage');
    // From tablets up the star sits in the bar's actions; on phones it is a row of the account menu
    // (john 2026-11-29, BUG-047), so it never sits beside the title or crowds the phone bar.
    expect(read('src/server/admin-shell.tsx')).toContain('<PinButton />');
    expect(read('src/server/admin-shell.tsx')).not.toContain('titleAction');
    expect(read('src/auth/user-menu.tsx')).toContain('phoneExtras={<PinMenuRow />}');
  });

  it('gives every settings page the shared title: no plain h1 under Settings', () => {
    const pages = sourceFiles(join(__dirname, '..', 'app/(shell)/settings'));
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) expect(readFileSync(page, 'utf8'), page).not.toContain('<h1');
  });

  it('draws one pin on a wallet page: in the top bar, not beside the title', () => {
    const wallet = read('src/wallet/wallet-page.tsx');
    expect(wallet).toContain('<PageHeader title={title}');
    expect(wallet).not.toContain('pinInPage');
  });

  it('has no second column: the back link shows only below the sidebar breakpoint', () => {
    expect(shell).not.toContain('min-[1180px]');
    expect(shell).not.toContain('SettingsSubNav');
    expect(shell).toMatch(/md:hidden[^]*<BackLink href="\/settings"/);
  });

  it('keeps every hub link tall enough to touch', () => {
    expect(read('../../packages/ui/src/settings/settings-hub.tsx')).toContain('min-h-12');
  });

  it('puts the hub cards on one column on phones and two from 640px, never three', () => {
    const hub = read('../../packages/ui/src/settings/settings-hub.tsx');
    expect(hub).toContain('columns-1');
    expect(hub).toContain('sm:columns-2');
    expect(hub).not.toContain('columns-3');
    expect(hub).toContain('break-inside-avoid');
  });
});

describe('products page title', () => {
  it('shows the page title, not a screen-reader-only h1', () => {
    const page = readFileSync(
      join(__dirname, '..', 'app/(shell)/catalog/products/page.tsx'),
      'utf8',
    );
    expect(page).toContain('<PageHeader title={title} className="mb-4" />');
    expect(page).not.toContain('sr-only');
  });
});
