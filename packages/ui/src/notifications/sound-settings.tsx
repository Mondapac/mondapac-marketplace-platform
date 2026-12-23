'use client';

import { useId } from 'react';
import { Button } from '../form/button.tsx';
import { SegmentedControl } from '../form/segmented-control.tsx';
import { SwitchRow } from '../form/switch-row.tsx';
import { Icon } from '../icon/icon.tsx';
import { RING_VOLUMES, type RingVolume } from './notices.ts';
import { RING_TONES, type RingTone } from './sounds.ts';
import type { FeedNotice, NoticeFeed } from './use-notice-feed.ts';

export interface SoundSettingsLabels {
  readonly title: string;
  /** Says that a change here is saved at once, for this device only. */
  readonly caption: string;
  /** Each switch, by the id of its group. */
  readonly groups: Readonly<Record<string, { readonly label: string; readonly help?: string }>>;
  /** The ring's name and its choices; absent where the panel does not offer the choice. */
  readonly tone?: { readonly label: string } & Readonly<Record<RingTone, string>>;
  readonly volume: { readonly label: string } & Readonly<Record<RingVolume, string>>;
  /** Reminds of the device's own volume, which the panel cannot see. */
  readonly deviceVolume: string;
  readonly test: string;
  /** Under a switch that must stay on: who decided so. */
  readonly locked?: string;
  /** The panel's page with the settings behind this device's. */
  readonly page?: { readonly href: string; readonly label: string };
}

export interface SoundSettingsProps {
  readonly sound: NoticeFeed<FeedNotice>['sound'];
  readonly labels: SoundSettingsLabels;
  readonly id?: string;
}

/**
 * The sound of this device: a switch per group, the ring, its volume and a test. Every change is
 * saved at once, on this device only.
 */
export function SoundSettings({ sound, labels, id }: SoundSettingsProps) {
  const titleId = useId();
  const { tone, volume } = labels;
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="flex flex-col gap-4 border-b border-line bg-subtle px-4 py-4 sm:px-6"
    >
      <div>
        <h3 id={titleId} className="text-sm font-semibold">
          {labels.title}
        </h3>
        <p className="text-sm text-fg-muted">{labels.caption}</p>
      </div>
      {sound.groups.map((group) => {
        const text = labels.groups[group.id];
        return text === undefined ? null : (
          <SwitchRow
            key={group.id}
            label={text.label}
            help={text.help}
            caption={sound.defaults.mayTurnOff ? undefined : labels.locked}
            disabled={!sound.defaults.mayTurnOff}
            checked={group.on}
            onCheckedChange={(on) => sound.setGroup(group.id, on)}
          />
        );
      })}
      {tone === undefined ? null : (
        <div className="flex flex-col gap-1.5">
          <span aria-hidden="true" className="text-sm font-medium">
            {tone.label}
          </span>
          <SegmentedControl
            label={tone.label}
            touch
            value={sound.tone}
            options={RING_TONES.map((value) => ({ value, label: tone[value] }))}
            onChange={(value) => sound.setTone(value as RingTone)}
          />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span aria-hidden="true" className="text-sm font-medium">
          {volume.label}
        </span>
        <SegmentedControl
          label={volume.label}
          touch
          value={sound.volume}
          options={RING_VOLUMES.map((value) => ({ value, label: volume[value] }))}
          onChange={(value) => sound.setVolume(value as RingVolume)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-48 text-sm text-fg-muted">{labels.deviceVolume}</p>
        <Button variant="secondary" onClick={sound.test}>
          <Icon name="volume" />
          {labels.test}
        </Button>
      </div>
      {labels.page === undefined ? null : (
        <a
          href={labels.page.href}
          className="self-start text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {labels.page.label}
        </a>
      )}
    </section>
  );
}
