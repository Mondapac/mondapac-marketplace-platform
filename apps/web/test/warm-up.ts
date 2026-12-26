import { queryByRole, screen } from '@testing-library/dom';
import { beforeEach } from 'vitest';

// The first by-role query of a test file is far slower than the next ones: jsdom sets up its styles
// on the first `getComputedStyle`, and the first miss loads the printer of the page. `findBy` spends
// its own one second on that, so on a busy CI runner a test could run out of time before the page
// had even asked for its data. Done once here, before any test and outside every wait.
if (typeof document !== 'undefined') {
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

// Every test starts as a new browser tab: the store keeps some of its state there for the page
// loads between the shop and checkout (src/shell/tab-state.ts).
beforeEach(() => {
  if (typeof window !== 'undefined') window.sessionStorage.clear();
});
