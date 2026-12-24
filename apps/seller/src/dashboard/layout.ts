import type { GridLayout, GridSpan } from '@mondapac/ui';

// Where each part of the seller dashboard sits. The page order is the phone order, the reading
// order and the Tab order: title, notices, tasks, period, figures, chart, goal, then the cards that
// stay for now. Below `xl` nothing is moved. From `xl` (where, beside the menu, a third of the page
// is wide enough for the tasks and the goal) `order` puts the period on the title's row and the
// tasks beside the chart, with the goal under them.
//
// Which cards there are is known before any read answers (each has its key), so the spans leave no
// hole. Whether tasks wait is known only from their answer: the tasks card then is one short row
// that says `data-tasks-clear`, and the grid (`group/dash`) reacts to it: the goal moves up under
// the row, beside the chart, and the last row is shared by two cards instead of three.

/** The class of the grid the `group-has` rules below look at. */
export const GRID_CLASS = 'group/dash';

// Whole class names, so Tailwind finds them.
const XL_SPAN = {
  3: 'xl:col-span-3',
  4: 'xl:col-span-4',
  6: 'xl:col-span-6',
  8: 'xl:col-span-8',
  9: 'xl:col-span-9',
  12: 'xl:col-span-12',
} as const;

/** An item in page order: its columns below `xl`, then its columns and place from `xl` up. */
const item = (span: GridSpan, wide: GridSpan, place: string): GridLayout => ({
  mobileOrder: 'page',
  span,
  className: `${XL_SPAN[wide]} ${place}`,
});

/** The line that stands in for the figures of a refused range; Next payout sits beside it. */
export const noteLayout = (payout: boolean): GridLayout => item(12, payout ? 8 : 12, 'xl:order-4');

export interface KpiLayouts {
  readonly figure: GridLayout;
  readonly chart: GridLayout;
  readonly goal: GridLayout;
  readonly categories: GridLayout;
}

export interface DashboardLayouts extends KpiLayouts {
  readonly tasks: GridLayout;
  readonly stock: GridLayout;
}

export interface Shown {
  /** Headline cards in the page: 0 to 4. */
  readonly figures: number;
  /** The sales chart, the goal and the categories (one read, one key). */
  readonly chart: boolean;
  readonly tasks: boolean;
  readonly stock: boolean;
}

const CLEAR_HALF = 'xl:group-has-data-tasks-clear/dash:col-span-6';
const CLEAR_FULL = 'xl:group-has-data-tasks-clear/dash:col-span-12';

export function layoutOf({ figures, chart, tasks, stock }: Shown): DashboardLayouts {
  // Two or four headline cards fill a row; a lone one (a refused range) sits beside the note.
  const figure: GridLayout =
    figures === 1
      ? item(12, 4, 'xl:order-4')
      : {
          ...item(figures > 2 ? 3 : 6, figures > 2 ? 3 : 6, 'xl:order-4'),
          tabletSpan: 6,
          phoneSpan: 6,
        };
  if (!chart) {
    const wide = tasks && stock ? 6 : 12;
    const absent = item(12, 12, 'xl:order-5');
    return {
      figure,
      tasks: item(12, wide, `xl:order-6 ${CLEAR_FULL}`),
      stock: item(12, wide, `xl:order-7 ${CLEAR_FULL}`),
      chart: absent,
      goal: absent,
      categories: absent,
    };
  }
  if (!tasks) {
    return {
      figure,
      chart: item(12, 8, 'xl:order-5'),
      tasks: item(12, 4, 'xl:order-6'),
      goal: item(6, 4, 'xl:order-6'),
      categories: item(6, stock ? 6 : 12, 'xl:order-7'),
      stock: item(12, 6, 'xl:order-7'),
    };
  }
  return {
    figure,
    chart: item(12, 8, 'xl:order-5 xl:group-has-data-tasks-clear/dash:row-span-2'),
    tasks: item(12, 4, 'xl:order-6'),
    goal: item(6, 4, 'xl:order-8 xl:group-has-data-tasks-clear/dash:order-6'),
    categories: item(6, stock ? 4 : 8, `xl:order-7 ${stock ? CLEAR_HALF : CLEAR_FULL}`),
    stock: item(12, 4, `xl:order-7 ${CLEAR_HALF}`),
  };
}
