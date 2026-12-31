import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// A link to a product page is never prefetched. One product page is many API reads, and a list
// shows dozens of such links: prefetching them made about 100 of the 165 API calls of one category
// visit, enough for the list's own read to pass its time limit on a slow server.
//
// Not seen here: an address that arrives from elsewhere (a prop, `item.href`) in a file that
// HANDED_IN does not name: add it there. Links an admin typed (banners, sliders, menus) may point to
// a product too; they are few on a page and stay as they are.

const WEB = fileURLToPath(new URL('../../', import.meta.url));

/** What makes a product address (storefront/links.ts, home/product-card.tsx). */
const PRODUCT_ADDRESS = /\b(?:productHref|cardHref)\(|[`'"]\/p\//u;

/** Links whose product address comes from outside the file: the text of their `href`. */
const HANDED_IN: Readonly<Record<string, string>> = {
  'src/home/add-control.tsx': 'href',
  'src/search/suggest-box.tsx': 'p.href',
};

interface ProductLink {
  readonly at: string;
  readonly prefetch: string | undefined;
}

/** The product links of one source file: `href` holds a product address, or a constant that does. */
function productLinksOf(file: string, text: string): ProductLink[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const constants = new Set<string>();
  const links: ProductLink[] = [];
  const visit = (node: ts.Node, act: (node: ts.Node) => void): void => {
    act(node);
    ts.forEachChild(node, (child) => visit(child, act));
  };
  visit(source, (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      !ts.isArrowFunction(node.initializer) &&
      PRODUCT_ADDRESS.test(node.initializer.getText(source))
    ) {
      constants.add(node.name.text);
    }
  });
  visit(source, (node) => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    if (node.tagName.getText(source) !== 'Link') return;
    const valueOf = (name: string): string | undefined => {
      const found = node.attributes.properties.find(
        (p) => ts.isJsxAttribute(p) && p.name.getText(source) === name,
      );
      if (found === undefined || !ts.isJsxAttribute(found)) return undefined;
      const value = found.initializer;
      if (value === undefined) return 'true';
      return ts.isJsxExpression(value) ? value.expression?.getText(source) : value.getText(source);
    };
    const href = valueOf('href');
    if (href === undefined) return;
    if (!PRODUCT_ADDRESS.test(href) && !constants.has(href) && HANDED_IN[file] !== href) return;
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    links.push({ at: `${file}:${line}`, prefetch: valueOf('prefetch') });
  });
  return links;
}

const files = ['src', 'app'].flatMap((folder) =>
  readdirSync(join(WEB, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.tsx') && !/\.(?:spec|test)\.tsx$/u.test(name))
    .map((name) => relative(WEB, join(WEB, folder, name)).replaceAll('\\', '/')),
);
const links = files.flatMap((file) => productLinksOf(file, readFileSync(join(WEB, file), 'utf8')));

describe('links to a product page', () => {
  it('are never prefetched', () => {
    expect(links.filter((link) => link.prefetch !== 'false').map((link) => link.at)).toEqual([]);
  });

  it('are found in every place that shows products', () => {
    const found = new Set(links.map((link) => link.at.replace(/:\d+$/u, '')));
    expect([...found].sort()).toEqual([
      'src/account/reviews.tsx',
      'src/assistant/assistant-widget.tsx',
      'src/assistant/cart-card-views.tsx',
      'src/cart/cart-parts.tsx',
      'src/home/add-control.tsx',
      'src/home/product-card.tsx',
      'src/home/showcase-section.tsx',
      'src/offers/store-offer-lines.tsx',
      'src/search/suggest-box.tsx',
    ]);
  });

  it('are caught when a new one forgets it', () => {
    const text = `const to = productHref(id); const a = <Link href={to}>x</Link>;
      const b = <Link href={\`/p/\${id}\`} prefetch={false} />; const c = <Link href="/cart" />;`;
    expect(productLinksOf('new.tsx', text).map((link) => link.prefetch)).toEqual([
      undefined,
      'false',
    ]);
  });
});
