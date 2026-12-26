'use client';

import { Banner, Button, Dialog, Select, TextAreaField, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import type { CustomerGroup } from '../customers/groups-types.ts';
import { useEditorLeave } from '../shared/form-save-bar.tsx';
import { languageName, partsText } from '../shared/intl.ts';
import {
  EMAIL_KINDS,
  MAX_BUTTON,
  MAX_HEADING,
  MAX_PARAGRAPH,
  MAX_PARAGRAPHS,
  MAX_PUSH_BODY,
  MAX_PUSH_TITLE,
  MAX_SUBJECT,
  campaignEmailsPath,
  emailPath,
  emailProblemOf,
  fieldProblemsOf,
  isPushTexts,
  isStale,
  paragraphsOf,
  type CampaignEmail,
  type EmailChannel,
  type EmailField,
  type EmailProblem,
  type FieldProblem,
} from './email-types.ts';
import type { CampaignLink } from './link-types.ts';
import { useMessageWords } from './use-message-words.ts';

type TextFieldName = Exclude<EmailField, 'linkId' | 'groupId'>;
/** The texts of one language as typed; the lines of `text` are the paragraphs of an email. */
type TextForm = Readonly<Partial<Record<TextFieldName, string>>>;
const EMPTY: TextForm = {};
const isEmpty = (texts: TextForm) => Object.values(texts).every((text: string) => !text.trim());

const formOf = (texts: CampaignEmail['texts'][string]): TextForm => {
  if (isPushTexts(texts)) return { title: texts.title, body: texts.body };
  const { subject, heading, paragraphs, button } = texts;
  return { subject, heading, text: paragraphs.join('\n'), button };
};
const textsOf = (channel: EmailChannel, form: TextForm): CampaignEmail['texts'][string] =>
  channel === 'push'
    ? { title: form.title ?? '', body: form.body ?? '' }
    : {
        subject: form.subject ?? '',
        heading: form.heading ?? '',
        paragraphs: paragraphsOf(form.text ?? ''),
        button: form.button ?? '',
      };

/**
 * Writes an email or a phone notification of a campaign, or changes a draft (marketing plan PR 5.3
 * and 5.5). The first language of
 * the Market is required; another one is left out as long as nothing is written in it, and its
 * customers get the first.
 */
export function EmailFormDialog({
  campaignId,
  channel,
  email,
  languages,
  links,
  groups,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly campaignId: string;
  readonly channel: EmailChannel;
  readonly email: CampaignEmail | null;
  readonly languages: readonly string[];
  readonly links: readonly CampaignLink[];
  /** Null: the admin may not read the groups, or they cannot be read now. */
  readonly groups: readonly CustomerGroup[] | null;
  readonly csrfToken: string;
  readonly onClose: (stale: boolean) => void;
  readonly onDone: () => void;
}) {
  const locale = useLocale();
  const t = useMessageWords(channel);
  const td = useTranslations('campaigns.dialog');
  const first = languages[0] ?? 'en';
  const [initial] = useState(() => ({
    kind: email?.kind ?? 'offers',
    linkId: email?.linkId ?? links.find((link) => link.active)?.id ?? '',
    groupId: email?.groupId ?? '',
    texts: Object.fromEntries(
      Object.entries(email?.texts ?? {}).map(([language, texts]) => [language, formOf(texts)]),
    ),
  }));
  const saved: TextForm | undefined = initial.texts[first];
  const [form, setForm] = useState(initial);
  const [language, setLanguage] = useState(first);
  const [refused, setRefused] = useState<readonly FieldProblem[]>([]);
  const [problem, setProblem] = useState<EmailProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const body = useRef<HTMLFormElement>(null);
  const [attempts, setAttempts] = useState(0);
  const id = useId();
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const leave = useEditorLeave(dirty, (saved?.title ?? saved?.subject) || t('new'));
  const stale = isStale(problem);
  const texts = form.texts[language] ?? EMPTY;

  // After a save that was refused, the first wrong field takes the focus, in the same commit that shows
  // its error: a passive effect would run a task later.
  useLayoutEffect(() => {
    if (attempts === 0) return;
    body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  const close = () => {
    if (saving) return;
    if (stale) onClose(true);
    else leave.confirm(() => onClose(false));
  };
  /** What the API found in a field goes once the field is changed. */
  const settle = (field: EmailField, of: string | null) =>
    setRefused((current) =>
      current.filter((one) => one.field !== field || (of !== null && one.language !== of)),
    );
  const errorOf = (field: EmailField): string | undefined => {
    const own = field === 'linkId' || field === 'groupId' ? null : language;
    const found = refused.find((one) => one.field === field && one.language === own);
    if (found === undefined) return undefined;
    const words = t(`error.${found.code}`, { max: MAX_OF[field] ?? 0 });
    return found.paragraph === null
      ? words
      : t('error.paragraph', { number: found.paragraph, problem: words });
  };
  const text = (field: TextFieldName) => ({
    dir: 'auto',
    lang: language,
    autoComplete: 'off',
    value: texts[field] ?? '',
    error: errorOf(field),
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      settle(field, language);
      setForm((current) => ({
        ...current,
        texts: {
          ...current.texts,
          [language]: { ...(current.texts[language] ?? EMPTY), [field]: value },
        },
      }));
    },
  });

  async function save() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setProblem(null);
    const written = languages.filter((one) => one === first || !isEmpty(form.texts[one] ?? EMPTY));
    const request = {
      // Left out for an email, so that an API of the release before still takes it.
      ...(channel === 'push' ? { channel } : {}),
      kind: form.kind,
      linkId: form.linkId,
      groupId: form.groupId === '' ? null : form.groupId,
      texts: Object.fromEntries(
        written.map((one) => [one, textsOf(channel, form.texts[one] ?? EMPTY)]),
      ),
    };
    const result = await (email === null
      ? callApi('POST', campaignEmailsPath(campaignId), request, csrfToken)
      : callApi(
          'PATCH',
          emailPath(email.id),
          { ...request, expectedVersion: email.version },
          csrfToken,
        ));
    busy.current = false;
    setSaving(false);
    if (result.ok) return onDone();
    if (result.failure.status === 401) return window.location.assign('/session-ended');
    const found = fieldProblemsOf(result.failure);
    if (found === null) return setProblem(emailProblemOf(result.failure));
    setRefused(found);
    setAttempts((count) => count + 1);
    // The first language with something to put right comes into view.
    const wrong = languages.find((one) => found.some((each) => each.language === one));
    if (wrong !== undefined && !found.some((each) => each.language === language)) {
      setLanguage(wrong);
    }
  }

  const known = groups?.some((group) => group.groupId === form.groupId) ?? false;
  return (
    <>
      <Dialog
        open
        size="form"
        title={t(email === null ? 'new' : 'edit-title')}
        onClose={close}
        actions={
          stale ? (
            <Button onClick={close}>{td('reload')}</Button>
          ) : (
            <>
              <Button variant="secondary" disabled={saving} onClick={close}>
                {td('cancel')}
              </Button>
              <Button type="submit" form={id} loading={saving}>
                {t('save')}
              </Button>
            </>
          )
        }
      >
        <form
          id={id}
          ref={body}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void save();
          }}
        >
          <Select
            label={t('kind.label')}
            help={t('kind.help')}
            value={form.kind}
            options={EMAIL_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
            onChange={({ target }) =>
              setForm((current) => ({
                ...current,
                kind: EMAIL_KINDS.find((kind) => kind === target.value) ?? current.kind,
              }))
            }
          />
          <Select
            label={t('group.label')}
            help={t(groups === null ? 'group.no-access' : 'group.help')}
            error={errorOf('groupId')}
            value={form.groupId}
            options={[
              { value: '', label: t('group.everyone') },
              ...(form.groupId === '' || known
                ? []
                : [{ value: form.groupId, label: t('group.unknown') }]),
              ...(groups ?? []).map((group) => ({ value: group.groupId, label: group.name })),
            ]}
            onChange={({ target }) => {
              settle('groupId', null);
              setForm((current) => ({ ...current, groupId: target.value }));
            }}
          />
          {languages.length > 1 ? (
            <Select
              label={t('language.label')}
              help={t('language.help', { language: languageName(first, locale) })}
              value={language}
              options={languages.map((one) => ({
                value: one,
                label: refused.some((each) => each.language === one)
                  ? t('language.wrong', { language: languageName(one, locale) })
                  : isEmpty(form.texts[one] ?? EMPTY)
                    ? t('language.empty', { language: languageName(one, locale) })
                    : languageName(one, locale),
              }))}
              onChange={({ target }) => setLanguage(target.value)}
            />
          ) : null}
          {channel === 'push' ? (
            <>
              <TextField
                label={t('title-field.label')}
                help={t('title-field.help')}
                maxLength={MAX_PUSH_TITLE}
                {...text('title')}
              />
              <TextField
                label={t('body-field.label')}
                help={t('body-field.help', { max: MAX_PUSH_BODY })}
                maxLength={MAX_PUSH_BODY}
                {...text('body')}
              />
            </>
          ) : (
            <>
              <TextField
                label={t('subject.label')}
                help={t('subject.help')}
                maxLength={MAX_SUBJECT}
                {...text('subject')}
              />
              <TextField
                label={t('heading.label')}
                help={t('heading.help')}
                maxLength={MAX_HEADING}
                {...text('heading')}
              />
              <TextAreaField
                label={t('text.label')}
                help={t('text.help', { lines: MAX_PARAGRAPHS, max: MAX_PARAGRAPH })}
                {...text('text')}
              />
              <TextField
                label={t('button.label')}
                help={t('button.help')}
                maxLength={MAX_BUTTON}
                {...text('button')}
              />
            </>
          )}
          <Select
            label={t('link.label')}
            help={t('link.help')}
            error={errorOf('linkId')}
            value={form.linkId}
            options={links
              .filter((link) => link.active || link.id === form.linkId)
              .map((link) => ({
                value: link.id,
                label: partsText([link.label, link.path], locale),
              }))}
            onChange={({ target }) => {
              settle('linkId', null);
              setForm((current) => ({ ...current, linkId: target.value }));
            }}
          />
          {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
        </form>
      </Dialog>
      {leave.dialog}
    </>
  );
}

const MAX_OF: Readonly<Partial<Record<EmailField, number>>> = {
  subject: MAX_SUBJECT,
  heading: MAX_HEADING,
  text: MAX_PARAGRAPH,
  button: MAX_BUTTON,
  title: MAX_PUSH_TITLE,
  body: MAX_PUSH_BODY,
};
