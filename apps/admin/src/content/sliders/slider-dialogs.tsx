'use client';

import { RadioGroup, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import { DocumentDialog } from '../document-dialog.tsx';
import { lengthOf } from './slider-document.ts';
import type { SliderTranslate } from './slider-tools.ts';
import {
  SLIDERS_API_PATH,
  SLIDERS_PATH,
  sliderApiPath,
  type SliderRow,
  type SliderView,
} from './slider-types.ts';

/** The API's own limit of a slider's name; the list does not answer it. */
const NAME_MAX = 80;
export type SliderRef = Pick<SliderRow, 'id' | 'name' | 'version'>;

/** The codes that mean the slider changed under the admin: the page is read again. */
const STALE_CODES: ReadonlySet<string> = new Set([
  'storefront.conflict',
  'storefront.slider-not-found',
  'storefront.version-not-found',
  'storefront.slider-slide-not-found',
  'storefront.slider-not-published',
]);
export const isStale = (problem: DocumentProblem | null): boolean =>
  problem !== null && STALE_CODES.has(problem.code);

/** The refusals with words of their own, by the API's code. */
const REFUSALS = {
  'storefront.conflict': 'conflict',
  'storefront.slider-not-found': 'gone',
  'storefront.version-not-found': 'version-gone',
  'storefront.sliders-full': 'full',
  'storefront.slider-version-limit': 'version-limit',
  'storefront.slider-incomplete': 'incomplete',
  'storefront.nothing-to-publish': 'nothing',
  'storefront.slider-not-published': 'not-published',
  'storefront.slider-live': 'live',
  'storefront.slider-in-use': 'in-use',
  'storefront.slider-slide-not-found': 'slide-gone',
  'storefront.slider-slide-link': 'slide-link',
  'storefront.slider-too-many-live': 'too-many-live',
  'access.unavailable': 'unavailable',
  network: 'network',
} as const;

export function problemText(problem: DocumentProblem, t: SliderTranslate): string {
  if (problem.status === 403) return t('refused.denied');
  if (problem.status === 413) return t('refused.too-large');
  const known = Object.hasOwn(REFUSALS, problem.code)
    ? REFUSALS[problem.code as keyof typeof REFUSALS]
    : 'other';
  return t(`refused.${known}`);
}

/** One command on a slider in a dialog. See {@link DocumentDialog}. */
export function SliderDialog({
  problem,
  ...dialog
}: Omit<Parameters<typeof DocumentDialog>[0], 'labels' | 'refusal' | 'stale'> & {
  readonly problem: DocumentProblem | null;
}) {
  const t = useTranslations('content.sliders');
  return (
    <DocumentDialog
      {...dialog}
      labels={{ cancel: t('cancel'), reload: t('reload') }}
      refusal={
        problem === null || problem.code === 'validation.failed' ? null : problemText(problem, t)
      }
      stale={isStale(problem)}
    />
  );
}

type NameCode = 'required' | 'too-long' | 'markup';
const nameCode = (name: string): NameCode | null =>
  lengthOf(name) === 0
    ? 'required'
    : lengthOf(name) > NAME_MAX
      ? 'too-long'
      : /[<>]/u.test(name)
        ? 'markup'
        : null;

function NameField({
  value,
  tried,
  refused,
  onChange,
}: {
  readonly value: string;
  readonly tried: boolean;
  /** The API did not take the name. */
  readonly refused: boolean;
  readonly onChange: (name: string) => void;
}) {
  const t = useTranslations('content.sliders');
  const code = nameCode(value) ?? (refused ? 'invalid' : null);
  return (
    <TextField
      label={t('name.label')}
      value={value}
      autoComplete="off"
      help={t('name.help', { max: NAME_MAX })}
      error={tried && code !== null ? t(`error.${code}`, { max: NAME_MAX }) : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** A new slider, empty or as a copy. It opens in the editor as a draft; buyers see nothing. */
export function CreateSliderDialog({
  source,
  sliders,
  csrfToken,
  onClose,
}: {
  /** The slider to copy; without it the admin chooses how to start. */
  readonly source?: Pick<SliderRow, 'id' | 'name'> | undefined;
  readonly sliders: readonly Pick<SliderRow, 'id' | 'name'>[];
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const router = useRouter();
  const command = useDocumentCommand<SliderView>(csrfToken);
  const [name, setName] = useState(
    source === undefined
      ? ''
      : [...t('create.copy-name', { name: source.name })].slice(0, NAME_MAX).join(''),
  );
  const [start, setStart] = useState(source === undefined ? 'empty' : 'copy');
  const [from, setFrom] = useState(source?.id ?? sliders[0]?.id ?? '');
  const [tried, setTried] = useState(false);
  const [opening, setOpening] = useState(false);

  async function create() {
    setTried(true);
    if (nameCode(name) !== null) return;
    const result = await command.run('POST', SLIDERS_API_PATH, {
      name: name.trim(),
      start: start === 'copy' ? { kind: 'copy', sliderId: from } : { kind: 'empty' },
    });
    if (result === null || !result.ok) return;
    // The dialog stays busy until the editor opens, so a second press makes no second slider.
    setOpening(true);
    router.push(`${SLIDERS_PATH}/${result.view.id}`);
  }

  return (
    <SliderDialog
      form
      title={
        source === undefined ? t('create.title') : t('create.copy-title', { name: source.name })
      }
      confirm={source === undefined ? t('create.confirm') : t('create.copy-confirm')}
      pending={command.pending || opening}
      problem={command.problem}
      onConfirm={() => void create()}
      onClose={onClose}
    >
      <NameField
        value={name}
        tried={tried}
        refused={command.problem?.code === 'validation.failed'}
        onChange={setName}
      />
      {source === undefined && sliders.length > 0 ? (
        <RadioGroup
          legend={t('create.start')}
          name="slider-start"
          value={start}
          options={(['empty', 'copy'] as const).map((kind) => ({
            value: kind,
            label: t(`create.${kind}`),
            help: t(`create.${kind}-help`),
          }))}
          onChange={setStart}
        />
      ) : null}
      {source === undefined && start === 'copy' ? (
        <Select
          label={t('create.from')}
          value={from}
          options={sliders.map((slider) => ({ value: slider.id, label: slider.name }))}
          onChange={(event) => setFrom(event.target.value)}
        />
      ) : null}
    </SliderDialog>
  );
}

export function RenameSliderDialog({
  slider,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly slider: SliderRef;
  readonly csrfToken: string;
  readonly onDone: (name: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const command = useDocumentCommand<SliderView>(csrfToken);
  const [name, setName] = useState(slider.name);
  const [tried, setTried] = useState(false);
  async function rename() {
    setTried(true);
    if (nameCode(name) !== null) return;
    const result = await command.run('PUT', `${sliderApiPath(slider.id)}/name`, {
      name: name.trim(),
    });
    if (result?.ok === true) onDone(result.view.name);
  }
  return (
    <SliderDialog
      form
      title={t('rename.title')}
      confirm={t('rename.confirm')}
      pending={command.pending}
      problem={command.problem}
      onConfirm={() => void rename()}
      onClose={onClose}
    >
      <NameField
        value={name}
        tried={tried}
        refused={command.problem?.code === 'validation.failed'}
        onChange={setName}
      />
    </SliderDialog>
  );
}

export function ArchiveSliderDialog({
  slider,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly slider: SliderRef;
  readonly csrfToken: string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const command = useDocumentCommand<null>(csrfToken);
  async function archive() {
    const result = await command.run('POST', `${sliderApiPath(slider.id)}/archive`, {
      expectedVersion: slider.version,
    });
    if (result?.ok === true) onDone();
  }
  return (
    <SliderDialog
      destructive
      title={t('archive.title', { name: slider.name })}
      confirm={t('archive.confirm')}
      pending={command.pending}
      problem={command.problem}
      onConfirm={() => void archive()}
      onClose={onClose}
    >
      <p className="m-0">{t('archive.body')}</p>
    </SliderDialog>
  );
}

/** Pausing takes the slider off the site at once, resuming puts it back: both are confirmed. */
export function PauseSliderDialog({
  slider,
  resume,
  csrfToken,
  onDone,
  onClose,
}: {
  readonly slider: SliderRef;
  readonly resume: boolean;
  readonly csrfToken: string;
  readonly onDone: (view: SliderView) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations(resume ? 'content.sliders.resume' : 'content.sliders.pause');
  const command = useDocumentCommand<SliderView>(csrfToken);
  async function send() {
    const result = await command.run(
      'POST',
      resume ? `${sliderApiPath(slider.id)}/resume` : `${sliderApiPath(slider.id)}/pause`,
      {},
    );
    if (result?.ok === true) onDone(result.view);
  }
  return (
    <SliderDialog
      title={t('title', { name: slider.name })}
      confirm={t('confirm')}
      pending={command.pending}
      problem={command.problem}
      onConfirm={() => void send()}
      onClose={onClose}
    >
      <p className="m-0">{t('body')}</p>
    </SliderDialog>
  );
}
