// The setup file of the panel tests (packages/ui, apps/admin, apps/seller); apps/web has its own.
// The first by-role query of a test file is far slower than the next ones: jsdom sets up its styles
// on the first `getComputedStyle`, and the first miss loads the printer of the page. `findBy` spends
// its own one second on that, so on a busy CI runner a test could run out of time before the page
// was drawn. Done once here, before any test and outside every wait. A spec without a page skips it.
if (typeof document !== 'undefined') {
  const { queryByRole, screen } = await import('@testing-library/dom');
  const box = document.createElement('div');
  box.innerHTML =
    '<section aria-label="a"><h2>b</h2><a href="/c">d</a><button>e</button></section>';
  document.body.append(box);
  queryByRole(box, 'button', { name: 'e' });
  try {
    screen.getByRole('button', { name: 'none' });
  } catch {
    // The miss is the point.
  }
  box.remove();
}

export {};
