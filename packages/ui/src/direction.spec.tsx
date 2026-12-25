// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LineAreaChart } from './dashboard/line-chart.tsx';
import { StatDelta } from './dashboard/stat-delta.tsx';
import { ChoiceChips } from './form/choice-chips.tsx';
import { OtpField } from './form/otp-field.tsx';
import { SegmentedControl } from './form/segmented-control.tsx';
import { TextField } from './form/text-field.tsx';
import { Icon, type IconName } from './icon/icon.tsx';
import { ActionMenu } from './overlay/action-menu.tsx';
import { LinkMenu } from './overlay/link-menu.tsx';
import { Menu } from './overlay/menu.tsx';
import { Popover } from './overlay/popover.tsx';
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

  it('an address or an amount reads left to right with its prefix in front', () => {
    render(
      <>
        <TextField label="Address" prefix="/go/" />
        <TextField label="Price" prefix="$" framedPrefix />
        <TextField label="Email" type="email" />
        <TextField label="Name" />
      </>,
    );
    const direction = (name: string) => getComputedStyle(screen.getByLabelText(name)).direction;
    expect(['Address', 'Price', 'Email'].map(direction)).toEqual(['ltr', 'ltr', 'ltr']);
    expect(direction('Name')).toBe(dir);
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

describe('a signed figure', () => {
  it('is isolated, so its sign stays in front in a right-to-left line', () => {
    render(
      <StatDelta value="+12.4%" direction="up" sentiment="good" comparedWith="vs last week" />,
    );
    expect(screen.getByText('+12.4%').tagName).toBe('BDI');
  });
});
