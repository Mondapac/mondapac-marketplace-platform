// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DistributionBar } from './dashboard/dashboard.tsx';
import { DonutChart } from './dashboard/donut-chart.tsx';
import { LineAreaChart } from './dashboard/line-chart.tsx';
import { StackedBarChart } from './dashboard/stacked-bar-chart.tsx';
import { StatDelta } from './dashboard/stat-delta.tsx';
import { ToastStack } from './feedback/toaster.tsx';
import { ChoiceChips } from './form/choice-chips.tsx';
import { OtpField } from './form/otp-field.tsx';
import { SegmentedControl } from './form/segmented-control.tsx';
import { TextField } from './form/text-field.tsx';
import { Icon, type IconName } from './icon/icon.tsx';
import { ListViewsBar } from './list/list-views-bar.tsx';
import { ActionMenu } from './overlay/action-menu.tsx';
import { LinkMenu } from './overlay/link-menu.tsx';
import { Menu } from './overlay/menu.tsx';
import { Popover } from './overlay/popover.tsx';
import { SidePanel } from './overlay/side-panel.tsx';
import { SettingInput, SettingRow } from './settings/setting-row.tsx';
import { AccountMenu } from './shell/account-menu.tsx';
import { Sidebar } from './shell/sidebar.tsx';
import { Tabs } from './shell/tabs.tsx';

// The kit in both directions: keys that follow the line of text, panels that open from the right
// edge, icons that turn round, and the parts that stay left to right on purpose.

const ABC = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'C' },
];

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('dir');
});

describe.each(['ltr', 'rtl'] as const)('the kit on a page written %s', (dir) => {
  const rtl = dir === 'rtl';
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const back = rtl ? 'ArrowRight' : 'ArrowLeft';
  beforeEach(() => {
    document.documentElement.dir = dir;
  });

  it.each([
    ['SegmentedControl', SegmentedControl],
    ['ChoiceChips', ChoiceChips],
  ])('%s moves along the line of text', (_name, Part) => {
    function Harness() {
      const [value, setValue] = useState('a');
      return <Part label="Pick" value={value} options={ABC} onChange={setValue} />;
    }
    render(<Harness />);
    const checked = () => document.querySelector('[aria-checked="true"]')?.textContent;
    const press = (key: string) => {
      const chosen = document.querySelector('[aria-checked="true"]');
      if (chosen !== null) fireEvent.keyDown(chosen, { key });
    };
    press(forward);
    expect(checked()).toBe('B');
    press(back);
    expect(checked()).toBe('A');
  });

  it('Tabs move along the line of text', () => {
    function Harness() {
      const [id, setId] = useState('a');
      return (
        <Tabs
          label="Views"
          panelId="panel"
          activeId={id}
          items={ABC.map(({ value, label }) => ({ id: value, label }))}
          onSelect={setId}
        />
      );
    }
    render(<Harness />);
    const active = () => screen.getByRole('tab', { selected: true });
    fireEvent.keyDown(active(), { key: forward });
    expect(active().textContent).toContain('B');
    fireEvent.keyDown(active(), { key: back });
    expect(active().textContent).toContain('A');
  });

  it('grouped list views move along the line of text', () => {
    function Harness() {
      const [id, setId] = useState('a');
      return (
        <ListViewsBar
          label="Views"
          activeId={id}
          items={ABC.map(({ value, label }) => ({ id: value, label }))}
          onSelect={setId}
          manage={null}
          groups={{
            label: 'Groups',
            chipsLabel: 'Open group',
            groups: [{ id: 'g', label: 'Group', viewIds: ['a', 'b', 'c'] }],
            onSelect: () => undefined,
            announce: '',
            saved: { label: 'Saved filters', save: null },
          }}
        />
      );
    }
    render(<Harness />);
    const chips = document.getElementById('views-chip-a')!;
    fireEvent.keyDown(chips, { key: forward });
    expect(document.activeElement?.id).toBe('views-chip-b');
    fireEvent.keyDown(document.activeElement!, { key: back });
    expect(document.activeElement?.id).toBe('views-chip-a');
  });

  it('the theme choice of the account menu moves along the line of text', () => {
    render(
      <AccountMenu
        name="Ada"
        email="ada@example.com"
        links={[]}
        theme="light"
        labels={{
          trigger: 'Account',
          pages: 'Pages',
          theme: 'Theme',
          signOut: 'Sign out',
          signingOut: 'Signing out',
          light: 'light',
          dark: 'dark',
          system: 'system',
        }}
        onSignOut={() => Promise.resolve(true)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    const radios = () => screen.getAllByRole('radio');
    const chosen = () => radios().findIndex((r) => r.getAttribute('aria-checked') === 'true');
    const start = chosen();
    fireEvent.keyDown(radios()[start]!, { key: forward });
    expect(chosen()).toBe((start + 1) % 3);
    fireEvent.keyDown(radios()[chosen()]!, { key: back });
    expect(chosen()).toBe(start);
  });

  it('a sidebar group opens towards its links and closes away from them', () => {
    const item = (id: string) =>
      ({ id, labelKey: id, icon: 'home', href: `/${id}`, group: 'g' }) as const;
    render(
      <Sidebar
        panelName="Admin"
        items={[
          { id: 'home', labelKey: 'home', icon: 'home', href: '/' },
          item('one'),
          item('two'),
        ]}
        groups={[{ id: 'g', labelKey: 'Group', icon: 'inbox' }]}
        activeId="home"
        label={(key) => key}
      />,
    );
    const group = screen.getByRole('button', { name: /Group/ });
    fireEvent.keyDown(group, { key: forward });
    expect(group.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(group, { key: back });
    expect(group.getAttribute('aria-expanded')).toBe('false');
  });

  // Each opens under a trigger at 400 to 500 px; jsdom gives the panel itself no width.
  it.each([
    ['ActionMenu', 'end', <ActionMenu key="a" label="Open" title="t" items={[]} />],
    ['LinkMenu', 'end', <LinkMenu key="l" label="Open" items={[]} badge={null} />],
    ['Menu', 'end', <Menu key="m" label="Open" text="Open" align="end" items={[]} />],
    [
      'Menu at the start',
      'start',
      <Menu key="s" label="Open" text="Open" align="start" items={[]} />,
    ],
    [
      'Popover',
      'start',
      <Popover key="p" label="Open" icon="sliders">
        {() => null}
      </Popover>,
    ],
  ])('%s lines up with the %s edge of its trigger', (_name, edge, part) => {
    render(part);
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.getBoundingClientRect = () => new DOMRect(400, 10, 100, 36);
    fireEvent.click(trigger);
    const panel = document.querySelector<HTMLElement>('[style*="left"]');
    expect(panel?.style.left).toBe((edge === 'end') === rtl ? '400px' : '500px');
  });

  it('charts keep time from left to right, and the right arrow goes to the later day', () => {
    const labels = { viewAsTable: 'Table', viewAsChart: 'Chart', dateColumn: 'Date' };
    const { container } = render(
      <LineAreaChart
        title="Sales"
        points={[
          { label: '1 Dec', value: 10 },
          { label: '2 Dec', value: 20 },
        ]}
        seriesLabel="Sales"
        formatValue={String}
        labels={labels}
      />,
    );
    const chart = screen.getByRole('img', { name: 'Sales' });
    expect(chart.getAttribute('class')).toContain('mp-chart');
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(screen.getByRole('status').textContent).toContain('2 Dec');
    const days = [...container.querySelectorAll('text')].filter((t) => /Dec/.test(t.textContent));
    expect(Number(days[0]?.getAttribute('x'))).toBeLessThan(Number(days[1]?.getAttribute('x')));
  });

  it('bars, donuts and their keys stay left to right too', () => {
    const labels = {
      viewAsTable: 'Table',
      viewAsChart: 'Chart',
      dateColumn: 'Date',
      categoryColumn: 'Category',
      valueColumn: 'Value',
      shareColumn: 'Share',
    };
    const shared = { formatValue: String, otherLabel: 'Other', totalLabel: 'Total', labels };
    const { container } = render(
      <>
        <StackedBarChart
          title="Bars"
          series={[{ id: 's', label: 'S' }]}
          points={[
            { label: 'Day 1', values: { s: 1 } },
            { label: 'Day 2', values: { s: 2 } },
          ]}
          {...shared}
        />
        <DonutChart
          title="Donut"
          segments={[
            { id: 'x', label: 'X', value: 2 },
            { id: 'y', label: 'Y', value: 1 },
          ]}
          {...shared}
        />
      </>,
    );
    expect(container.querySelectorAll('svg.mp-chart')).toHaveLength(2);
    const bars = screen.getByRole('img', { name: 'Bars' });
    fireEvent.keyDown(bars, { key: 'ArrowRight' });
    fireEvent.keyDown(bars, { key: 'ArrowRight' });
    expect(screen.getAllByRole('status')[0]?.textContent).toContain('Day 2');
    const first = container.querySelector('[data-segment="x"]')!;
    fireEvent.focus(first);
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('data-segment')).toBe('y');
  });

  it('an address or an amount reads left to right with its prefix in front', () => {
    render(
      <>
        <TextField label="Address" prefix="/go/" />
        <TextField label="Price" prefix="$" framedPrefix />
        <TextField label="Email" type="email" />
        <TextField label="Secret" type="password" showLabel="Show" hideLabel="Hide" />
        <SettingRow label="Support email">
          <SettingInput type="email" />
        </SettingRow>
        <SettingRow label="Limit">
          <SettingInput prefix="$" />
        </SettingRow>
        <TextField label="Name" />
      </>,
    );
    const direction = (name: string) => getComputedStyle(screen.getByLabelText(name)).direction;
    for (const name of ['Address', 'Price', 'Email', 'Secret', 'Support email', 'Limit']) {
      expect(direction(name), name).toBe('ltr');
    }
    expect(direction('Name')).toBe(dir);
    // The Show button turns with the field, so it never covers a revealed password.
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(direction('Secret')).toBe('ltr');
    expect(getComputedStyle(screen.getByRole('button', { name: 'Hide' })).direction).toBe('ltr');
  });

  it('a one-time code reads left to right', () => {
    const { container } = render(<OtpField label="Code" digitLabel={(at) => `Digit ${at}`} />);
    expect(container.querySelector('[dir="ltr"] input')).not.toBeNull();
  });
});

describe('icons', () => {
  const classOf = (name: IconName, mirror?: boolean) => {
    const { container } = render(
      <Icon name={name} {...(mirror === undefined ? {} : { mirror })} />,
    );
    return container.querySelector('svg')?.getAttribute('class');
  };

  it.each(['arrow-left', 'chevron-left', 'chevron-right', 'chevrons-left', 'log-out'] as const)(
    '%s turns round on a right-to-left page, once',
    (name) => {
      expect(classOf(name)?.match(/rtl:/g)).toHaveLength(1);
      expect(classOf(name, false)).not.toContain('rtl:');
    },
  );

  it.each(['check', 'clock', 'chevron-down', 'arrow-down', 'search', 'help'] as const)(
    '%s stays as it is',
    (name) => expect(classOf(name)).not.toContain('rtl:'),
  );
});

// jsdom draws no layout: these parts are placed by logical classes alone, which the pictures of
// test/direction-shots show. The tests hold those classes.
describe('parts placed by the side the text ends on', () => {
  it('a side panel is pushed to the end of the line', () => {
    const { container } = render(
      <SidePanel open={false} onClose={() => undefined} title="T" closeLabel="Close">
        x
      </SidePanel>,
    );
    expect(container.querySelector('dialog')?.className).toMatch(/\bms-auto\b/);
  });

  it('a toast sits at the end, slides in from there and its bar runs to the start', () => {
    const item = {
      id: '1',
      type: 'success',
      text: 'Saved',
      duration: 5000,
      paused: false,
      exiting: false,
      revision: 0,
    } as const;
    const { container } = render(
      <ToastStack items={[item]} labels={{ region: 'Notices', close: 'Close' }} />,
    );
    expect(screen.getByRole('region').className).toContain('md:end-4');
    expect(container.innerHTML).toContain('rtl:[--mp-toast-from:-24px]');
    expect(container.innerHTML).toContain('origin-left');
    expect(container.innerHTML).toContain('rtl:origin-right');
  });

  it('a distribution bar starts where its legend starts', () => {
    const { container } = render(
      <DistributionBar
        emptyLabel="None"
        parts={[{ id: 'a', label: 'A', value: 1, tone: 'info' }]}
      />,
    );
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('rtl:-scale-x-100');
  });
});

describe('a signed figure', () => {
  it('is isolated, so its sign stays in front in a right-to-left line', () => {
    render(
      <StatDelta value="+12.4%" direction="up" sentiment="good" comparedWith="vs last week" />,
    );
    expect(screen.getByText('+12.4%').tagName).toBe('BDI');
  });
});
