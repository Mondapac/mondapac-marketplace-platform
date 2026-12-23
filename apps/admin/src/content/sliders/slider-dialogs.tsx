'use client';

import { FileButton, RadioGroup, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import { DocumentDialog } from '../document-dialog.tsx';
import { lengthOf } from './slider-document.ts';
import {
  downloadSliderFile,
  readSliderFile,
  SLIDER_FILE_MAX_BYTES,
  type SliderFile,
} from './slider-file.ts';
import type { SliderTranslate } from './slider-tools.ts';
import {
  SLIDERS_API_PATH,
  SLIDERS_PATH,
  sliderApiPath,
  type SliderDocument,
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
  const [file, setFile] = useState<SliderFile | null>(null);
  const [fileProblem, setFileProblem] = useState<'bad' | 'large' | 'missing' | null>(null);
  const fileHelp = useId();
  const [from, setFrom] = useState(source?.id ?? sliders[0]?.id ?? '');
  const [tried, setTried] = useState(false);
  const [opening, setOpening] = useState(false);

  async function pick(picked: File | undefined) {
    setFile(null);
    setFileProblem(null);
    if (picked === undefined) return;
    if (picked.size > SLIDER_FILE_MAX_BYTES) {
      setFileProblem('large');
      return;
    }
    const read = readSliderFile(await picked.text());
    if (read === null) {
      setFileProblem('bad');
      return;
    }
    setFile(read);
    if (name.trim() === '') setName([...read.name].slice(0, NAME_MAX).join(''));
  }

  async function create() {
    setTried(true);
    if (nameCode(name) !== null) return;
    if (start === 'file' && file === null) {
      setFileProblem((now) => now ?? 'missing');
      return;
    }
    const result = await command.run('POST', SLIDERS_API_PATH, {
      name: name.trim(),
      start:
        start === 'copy'
          ? { kind: 'copy', sliderId: from }
          : start === 'file' && file !== null
            ? { kind: 'file', document: file.document }
            : { kind: 'empty' },
    });
    if (result === null || !result.ok) return;
    // The dialog stays busy until the editor opens, so a second press makes no second slider.
    setOpening(true);
    router.push(`${SLIDERS_PATH}/${result.view.id}`);
  }

  const refusedFields = command.problem?.code === 'validation.failed' ? command.problem.fields : [];
  // The API refused the file's slider, not the name: the message goes under the file.
  const documentRefused =
    start === 'file' && refusedFields.some(({ path }) => path.startsWith('start.document'));
  const fileMessage =
    fileProblem !== null
      ? t(`create.file-${fileProblem}`)
      : documentRefused && file !== null
        ? t('create.file-refused')
        : null;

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
        refused={
          command.problem?.code === 'validation.failed' &&
          (!documentRefused || refusedFields.some(({ path }) => path === 'name'))
        }
        onChange={setName}
      />
      {source === undefined ? (
        <RadioGroup
          legend={t('create.start')}
          name="slider-start"
          value={start}
          options={(sliders.length > 0
            ? (['empty', 'copy', 'file'] as const)
            : (['empty', 'file'] as const)
          ).map((kind) => ({
            value: kind,
            label: t(`create.${kind}`),
            help: t(`create.${kind}-help`),
          }))}
          onChange={setStart}
        />
      ) : null}
      {source === undefined && start === 'file' ? (
        <div className="flex flex-col items-start gap-1.5">
          <FileButton
            accept="application/json,.json"
            aria-describedby={fileHelp}
            aria-invalid={fileMessage !== null}
            onFiles={(files) => void pick(files?.[0])}
          >
            {file === null ? t('create.file-label') : t('create.file-other')}
          </FileButton>
          <p id={fileHelp} className="m-0 text-sm text-fg-muted">
            {fileMessage !== null ? (
              <span role="alert" className="text-critical-fg">
                {fileMessage}
              </span>
            ) : file !== null ? (
              t('create.file-ready', { name: file.name, count: file.document.slides.length })
            ) : (
              t('create.file-note')
            )}
          </p>
        </div>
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

/**
 * Copy to another Market (slider PR 4.2): saves the slider's saved draft as a slider file, which an
 * editor of the other Market opens with Create slider › From a slider file. Pictures uploaded in
 * this Market and links this Market's catalogue names are checked there again.
 */
export function CopyToMarketDialog({
  slider,
  document,
  onClose,
}: {
  readonly slider: Pick<SliderRow, 'id' | 'name'>;
  /** The saved draft, when the editor has it; else it is read. */
  readonly document?: SliderDocument | undefined;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<DocumentProblem | null>(null);

  async function save() {
    setProblem(null);
    if (document !== undefined) {
      downloadSliderFile({ name: slider.name, document });
      onClose();
      return;
    }
    setPending(true);
    const read = await callApi<SliderView>('GET', sliderApiPath(slider.id));
    setPending(false);
    if (!read.ok) {
      setProblem({ code: read.failure.code, status: read.failure.status, fields: [] });
      return;
    }
    downloadSliderFile({ name: read.body.name, document: read.body.draft.document });
    onClose();
  }

  return (
    <SliderDialog
      title={t('to-market.title', { name: slider.name })}
      confirm={t('to-market.confirm')}
      pending={pending}
      problem={problem}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <p className="m-0">{t('to-market.body')}</p>
      <ol className="m-0 list-decimal ps-5">
        <li>{t('to-market.step-save')}</li>
        <li>{t('to-market.step-open')}</li>
        <li>{t('to-market.step-check')}</li>
      </ol>
    </SliderDialog>
  );
}
