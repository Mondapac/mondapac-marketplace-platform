'use client';

import { SegmentedControl, Select, TextField } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { useBuilderCalls, type BuilderOutcome } from './builder-calls.ts';
import { KEY_PATTERN, planHref, PROGRAM_NAME_MAX, programHref, type Audience } from './types.ts';

/** A key made from a name: "Gold Pass" gives "gold-pass"; a name without Latin letters gives none. */
export const keyOf = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 32)
    .replace(/-+$/, '');

/** Name and key, with the key following the name until it is typed. */
function useNameAndKey(max: number) {
  const t = useTranslations('memberships.builder');
  const [name, setName] = useState('');
  const [ownKey, setOwnKey] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  const key = ownKey ?? keyOf(name);
  const value = { name: name.trim(), key: key.trim() };
  const nameWrong = value.name === '' || [...value.name].length > max;
  const keyWrong = !KEY_PATTERN.test(value.key);
  return {
    value,
    /** Marks what is wrong; true when both can be sent. */
    check: () => {
      setTried(true);
      return !nameWrong && !keyWrong;
    },
    /** The refusal was about the key, and it is marked. */
    refused: (outcome: Extract<BuilderOutcome<unknown>, { kind: 'refused' }>): boolean => {
      if (!outcome.fields.some(({ path, code }) => path === 'key' && code === 'taken'))
        return false;
      setTaken(value.key);
      return true;
    },
    fields: (
      <>
        <TextField
          label={t('new.name')}
          autoComplete="off"
          value={name}
          error={tried && nameWrong ? t('error.name-length', { max }) : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('new.key')}
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          value={key}
          help={t('new.key-help')}
          error={
            tried && keyWrong
              ? t('error.key')
              : taken !== null && taken === value.key
                ? t('error.key-taken')
                : undefined
          }
          onChange={(event) => setOwnKey(event.target.value)}
        />
      </>
    ),
  };
}

export function NewProgramDialog({
  csrfToken,
  onClose,
}: {
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('memberships.builder');
  const te = useTranslations('memberships.error');
  const router = useRouter();
  const calls = useBuilderCalls(csrfToken);
  const id = useNameAndKey(PROGRAM_NAME_MAX);
  const [audience, setAudience] = useState<Audience>('buyer');
  const [problem, setProblem] = useState<string | null>(null);

  async function create() {
    setProblem(null);
    if (!id.check()) return;
    const outcome = await calls.addProgram({ ...id.value, audience });
    if (outcome.kind === 'ok') router.push(programHref(outcome.body.id));
    else if (outcome.kind === 'refused' && !id.refused(outcome)) setProblem(outcome.problem);
  }

  return (
    <DocumentDialog
      form
      title={t('new.program')}
      confirm={t('new.create-program')}
      labels={{ cancel: t('cancel'), reload: t('load-latest') }}
      pending={calls.pending}
      refusal={problem === null ? null : te(problem as 'stale')}
      stale={false}
      onConfirm={() => void create()}
      onClose={onClose}
    >
      {id.fields}
      <SegmentedControl
        label={t('new.audience')}
        value={audience}
        options={[
          { value: 'buyer', label: t('audience-name.buyer') },
          { value: 'seller', label: t('audience-name.seller') },
        ]}
        onChange={(next) => setAudience(next === 'seller' ? 'seller' : 'buyer')}
      />
    </DocumentDialog>
  );
}

/** Adds a plan (a level of a buyer club) to a program and opens it. */
export function NewPlanDialog({
  program,
  nameMax,
  csrfToken,
  onClose,
}: {
  readonly program: {
    readonly id: string;
    readonly name: string;
    readonly audience: Audience;
    readonly plans: readonly { readonly id: string; readonly name: string }[];
  };
  readonly nameMax: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('memberships.builder');
  const te = useTranslations('memberships.error');
  const router = useRouter();
  const calls = useBuilderCalls(csrfToken);
  const id = useNameAndKey(nameMax);
  const [copyOf, setCopyOf] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function create() {
    setProblem(null);
    if (!id.check()) return;
    const outcome = await calls.addPlan(program.id, {
      ...id.value,
      copyOf: copyOf === '' ? null : copyOf,
    });
    if (outcome.kind === 'ok') router.push(planHref(program.id, outcome.body.id));
    else if (outcome.kind === 'refused' && !id.refused(outcome)) setProblem(outcome.problem);
  }

  return (
    <DocumentDialog
      form
      title={t('new.plan-title', { audience: program.audience, program: program.name })}
      confirm={t('new.create-plan', { audience: program.audience })}
      labels={{ cancel: t('cancel'), reload: t('load-latest') }}
      pending={calls.pending}
      refusal={problem === null ? null : te(problem as 'stale')}
      stale={false}
      onConfirm={() => void create()}
      onClose={onClose}
    >
      {id.fields}
      {program.plans.length === 0 ? null : (
        <Select
          label={t('new.start-from')}
          value={copyOf}
          options={[
            { value: '', label: t('new.empty') },
            ...program.plans.map((plan) => ({
              value: plan.id,
              label: t('new.copy-of', { name: plan.name }),
            })),
          ]}
          onChange={(event) => setCopyOf(event.target.value)}
        />
      )}
    </DocumentDialog>
  );
}
