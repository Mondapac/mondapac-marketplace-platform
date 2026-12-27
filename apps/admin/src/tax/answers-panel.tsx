'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  ConfirmAction,
  Dialog,
  LinkButton,
  Menu,
  SettingsPage,
  toast,
  type BadgeProps,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { LetterDownload } from './adviser-letter.tsx';
import { AnswerDecision } from './answer-decision.tsx';
import { AnswerDrawer } from './answer-drawer.tsx';
import { AnswerView } from './answer-view.tsx';
import {
  ANSWERS_PATH,
  isLegal,
  QUESTIONS_HREF,
  type AdviserAnswer,
  type AdviserAnswers,
  type AdviserTopic,
  type Topic,
  type TopicState,
} from './answers-types.ts';
import { isOutdated } from './errors.ts';
import { useAnswerWords } from './use-answer-words.ts';
import { useTaxCall } from './use-tax-call.ts';

const TONES: Readonly<Record<TopicState, BadgeProps['tone']>> = {
  waiting: 'attention',
  'must-change': 'critical',
  'on-hold': 'attention',
  answered: 'info',
  'in-use': 'success',
};

interface Open {
  readonly kind: 'new' | 'view' | 'record' | 'discard' | 'withdraw';
  /** Null: the form of a new answer, opened from the page's header. */
  readonly topic: Topic | null;
}

/**
 * Settings, Law & tax, Adviser answers (ADR-0073 decision 4; tax section PR 1.7): what the tax
 * adviser and the lawyer answered on each topic, with the letter. Every topic starts closed; a recorded answer that
 * says the plan is right opens it, and a withdrawal closes it for what is new. The server's answers
 * drive the page: after every change it is read again. Without the manage key the page only shows.
 */
export function AnswersPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: AdviserAnswers;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('tax-answers');
  const { dayText, letterLabel } = useAnswerWords();
  const [answers, setAnswers] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);
  const [outdated, setOutdated] = useState(false);
  /** Reasons typed so far, by answer, kept while the page is open. */
  const [reasons, setReasons] = useState<Readonly<Record<string, string>>>({});
  const close = () => setOpen(null);

  /** Reads the page again; false when that failed and it still shows the old answers. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<AdviserAnswers>('GET', ANSWERS_PATH);
    if (fresh.ok) setAnswers(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  const itemsOf = ({ topic, draft, recorded }: AdviserTopic) => {
    const item = (kind: Open['kind'], label: string) => ({
      id: kind,
      label,
      onSelect: () => setOpen({ kind, topic }),
    });
    const critical = { tone: 'critical' as const };
    return [
      item('view', t('menu.view')),
      ...(!canManage
        ? []
        : draft === null
          ? [item('new', t('menu.new'))]
          : [
              item('record', t('menu.record')),
              { ...item('discard', t('menu.discard')), ...critical },
            ]),
      ...(canManage && recorded !== null
        ? [{ ...item('withdraw', t('menu.withdraw')), ...critical }]
        : []),
    ];
  };

  const chosen =
    open === null ? undefined : answers.topics.find(({ topic }) => topic === open.topic);
  /** The answer the open question is about; null when another admin was first. */
  const subject: AdviserAnswer | null =
    (open?.kind === 'withdraw' ? chosen?.recorded : chosen?.draft) ?? null;
  const decision = open?.kind === 'record' || open?.kind === 'withdraw' ? open.kind : null;

  const head = 'px-4 py-3 text-start font-medium';
  return (
    <SettingsPage
      title={t('title')}
      actions={
        <>
          <LinkButton variant="secondary" href={QUESTIONS_HREF}>
            {t('print')}
          </LinkButton>
          {canManage && answers.topics.some(({ draft }) => draft === null) ? (
            <Button onClick={() => setOpen({ kind: 'new', topic: null })}>{t('new')}</Button>
          ) : null}
        </>
      }
      banner={
        outdated ? (
          <Banner tone="attention">{t('reload-failed')}</Banner>
        ) : canManage ? undefined : (
          <Banner tone="info">{t('read-only')}</Banner>
        )
      }
    >
      {(['tax', 'legal'] as const).map((group) => {
        const heading = t(`group.${group}`);
        const rows = answers.topics.filter(({ topic }) => isLegal(topic) === (group === 'legal'));
        return (
          <section key={group} aria-labelledby={`answers-${group}`} className="flex flex-col gap-2">
            <h2 id={`answers-${group}`} className="m-0 text-base font-semibold text-fg">
              {heading}
            </h2>
            <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
              <table className={CARD_TABLE.table}>
                <caption className="sr-only">{heading}</caption>
                <thead className={CARD_TABLE.head}>
                  <tr>
                    {(['topic', 'status', 'unlocks', 'answer', 'evidence'] as const).map(
                      (column) => (
                        <th key={column} scope="col" className={head}>
                          {t(`col.${column}`)}
                        </th>
                      ),
                    )}
                    <th scope="col" className={CARD_TABLE.actionsHead}>
                      {t('col.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className={CARD_TABLE.body}>
                  {rows.map((row) => {
                    const { topic, state, draft, recorded } = row;
                    const name = t(`topic.${topic}`);
                    return (
                      <tr key={topic} className={CARD_TABLE.row}>
                        <td className={`${CARD_TABLE.cell} font-medium text-fg`}>{name}</td>
                        <td className={CARD_TABLE.corner}>
                          <span className="flex flex-wrap gap-1">
                            <Badge tone={TONES[state]}>{t(`state.${state}`)}</Badge>
                            {draft === null ? null : <Badge tone="neutral">{t('prepared')}</Badge>}
                          </span>
                        </td>
                        <td className={CARD_TABLE.labelled} data-label={t('col.unlocks')}>
                          <span>{t(`unlocks.${topic}`)}</span>
                        </td>
                        <td className={CARD_TABLE.labelled} data-label={t('col.answer')}>
                          {recorded === null ? (
                            <span className="text-fg-muted">{t('no-answer')}</span>
                          ) : (
                            <span className="line-clamp-3 wrap-anywhere">
                              <bdi>{recorded.answer}</bdi>
                            </span>
                          )}
                        </td>
                        <td className={CARD_TABLE.labelled} data-label={t('col.evidence')}>
                          {recorded === null ? (
                            <span className="text-fg-muted">{t('no-letter')}</span>
                          ) : (
                            <div className="flex flex-col items-start gap-1">
                              <span className="text-sm text-fg-muted wrap-anywhere">
                                <bdi>{recorded.adviserName}</bdi>, {dayText(recorded.answeredOn)}
                              </span>
                              {recorded.letterId === null ? (
                                <span className="text-fg-muted">{t('letter.none')}</span>
                              ) : recorded.letterStored ? (
                                <LetterDownload
                                  letterId={recorded.letterId}
                                  answeredOn={recorded.answeredOn}
                                  name={letterLabel(recorded)}
                                />
                              ) : (
                                <span>{t('letter.deleted')}</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className={CARD_TABLE.actions}>
                          <Menu label={t('actions-for', { name })} items={itemsOf(row)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {open?.kind === 'new' ? (
        <AnswerDrawer
          answers={answers}
          initialTopic={open.topic}
          csrfToken={csrfToken}
          onClose={close}
          onPrepared={(topic) =>
            void reload().then((read) => setOpen(read ? { kind: 'record', topic } : null))
          }
          onReload={() => void reload()}
        />
      ) : null}
      {open?.kind === 'view' && chosen !== undefined ? (
        <AnswerView topic={chosen} onClose={close} />
      ) : null}
      {decision !== null && chosen !== undefined && subject !== null ? (
        <AnswerDecision
          key={subject.id}
          kind={decision}
          topic={chosen}
          answer={subject}
          csrfToken={csrfToken}
          reason={reasons[`${decision}-${subject.id}`] ?? ''}
          onReason={(reason) =>
            setReasons((all) => ({ ...all, [`${decision}-${subject.id}`]: reason }))
          }
          onClose={close}
          onReload={reload}
        />
      ) : null}
      {(decision !== null || open?.kind === 'discard') && subject === null ? (
        <Dialog
          open
          title={t('moved-title')}
          onClose={close}
          actions={<Button onClick={close}>{t('moved-ok')}</Button>}
        >
          <p className="m-0">{t('moved-body')}</p>
        </Dialog>
      ) : null}
      {open?.kind === 'discard' && chosen !== undefined && subject !== null ? (
        <DiscardDialog
          topic={chosen.topic}
          answer={subject}
          csrfToken={csrfToken}
          onClose={close}
          onReload={reload}
        />
      ) : null}
    </SettingsPage>
  );
}

/** Discarding a prepared answer asks first; it opened nothing yet, so no reason and no code. */
function DiscardDialog({
  topic,
  answer,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly topic: Topic;
  readonly answer: AdviserAnswer;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('tax-answers');
  const { errorOf } = useAnswerWords();
  const { send, pending, problem } = useTaxCall(csrfToken);
  const name = t(`topic.${topic}`);

  async function discard() {
    const path = `${ANSWERS_PATH}/${encodeURIComponent(answer.id)}/discard`;
    if ((await send('POST', path, { version: answer.version })) === null) return;
    onClose();
    toast.success(t('discard.done'));
    await onReload();
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('discard.title', { name })}
      body={t('discard.body')}
      rowName={name}
      confirmLabel={t('discard.confirm')}
      cancelLabel={t('discard.keep')}
      pending={pending}
      error={problem === null ? undefined : errorOf(problem)}
      onConfirm={() => void discard()}
      onCancel={() => {
        onClose();
        if (isOutdated(problem)) void onReload();
      }}
    />
  );
}
