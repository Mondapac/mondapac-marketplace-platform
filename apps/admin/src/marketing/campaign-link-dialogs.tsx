'use client';

import { Banner, Button, ConfirmAction, Dialog, Select, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { partsText } from '../shared/intl.ts';
import {
  MAX_LINK_LABEL,
  MAX_LINK_PAGE,
  MAX_PARTNER_NAME,
  MAX_SLUG,
  campaignLinksPath,
  campaignPartnersPath,
  linkPath,
  pageOf,
  partnerPath,
  problemOfLink,
  type CampaignLink,
  type CampaignPartner,
  type LinkProblem,
} from './link-types.ts';

interface DialogProps {
  readonly csrfToken: string;
  /** `stale`: what the page shows changed meanwhile and must be read again. */
  readonly onClose: (stale: boolean) => void;
  readonly onDone: (name: string) => void;
}

/** One change at a time; null is done. */
function useChange(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const busy = useRef(false);
  async function send(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object) {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(method, path, body, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return true;
    if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(problemOfLink(result.failure));
    return false;
  }
  return { pending, problem, send };
}

function FormDialog({
  title,
  action,
  change,
  fields,
  children,
  onClose,
  onSave,
}: {
  readonly title: string;
  readonly action: string;
  readonly change: ReturnType<typeof useChange>;
  /** The problems a field shows itself. */
  readonly fields: readonly LinkProblem[];
  readonly children: ReactNode;
  readonly onClose: (stale: boolean) => void;
  readonly onSave: () => void;
}) {
  const t = useTranslations('campaigns.links');
  const td = useTranslations('campaigns.dialog');
  const form = useId();
  const { pending, problem } = change;
  const stale = problem === 'changed' || problem === 'partner-taken';
  const close = () => {
    if (!pending) onClose(stale);
  };
  return (
    <Dialog
      open
      size="form"
      title={title}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{td('reload')}</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={pending} onClick={close}>
              {td('cancel')}
            </Button>
            <Button type="submit" form={form} loading={pending}>
              {action}
            </Button>
          </>
        )
      }
    >
      <form
        id={form}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          onSave();
        }}
      >
        {children}
        {problem === null || fields.includes(problem) ? null : (
          <Banner tone="critical">{t(`problem.${problem}`)}</Banner>
        )}
      </form>
    </Dialog>
  );
}

/** A new link, or the name and page of one: its address is fixed once it is made. */
export function CampaignLinkDialog({
  campaignId,
  link,
  siteOrigin,
  csrfToken,
  onClose,
  onDone,
}: DialogProps & {
  readonly campaignId: string;
  readonly link: CampaignLink | null;
  readonly siteOrigin: string | null;
}) {
  const t = useTranslations('campaigns.links');
  const change = useChange(csrfToken);
  const [slug, setSlug] = useState(link?.slug ?? '');
  const [label, setLabel] = useState(link?.label ?? '');
  const [page, setPage] = useState(link?.path ?? '/');
  const wrong = (...problems: readonly LinkProblem[]) =>
    change.problem !== null && problems.includes(change.problem)
      ? t(`problem.${change.problem}`)
      : undefined;

  async function save() {
    const terms = { label, path: pageOf(page, siteOrigin) };
    const saved =
      link === null
        ? await change.send('POST', campaignLinksPath(campaignId), { slug, ...terms })
        : await change.send('PATCH', linkPath(link.id), {
            expectedVersion: link.version,
            ...terms,
            active: link.active,
          });
    if (saved) onDone(label.trim());
  }

  return (
    <FormDialog
      title={link === null ? t('new-link') : t('edit-link', { name: link.label })}
      action={t(link === null ? 'create' : 'save')}
      change={change}
      fields={['slug', 'link-taken', 'label', 'path']}
      onClose={onClose}
      onSave={() => void save()}
    >
      <TextField
        label={t('label.label')}
        help={t('label.help')}
        error={wrong('label')}
        maxLength={MAX_LINK_LABEL}
        autoComplete="off"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
      />
      <TextField
        label={t('slug.label')}
        help={t(link === null ? 'slug.help' : 'slug.fixed')}
        error={wrong('slug', 'link-taken')}
        prefix="/go/"
        maxLength={MAX_SLUG}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={link !== null}
        value={slug}
        onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/\s+/g, '-'))}
      />
      <TextField
        label={t('page.label')}
        help={t('page.help')}
        error={wrong('path')}
        // Room for the site's origin, which is taken off an address that was pasted.
        maxLength={MAX_LINK_PAGE + (siteOrigin?.length ?? 0)}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={page}
        onChange={(event) => setPage(event.target.value)}
      />
    </FormDialog>
  );
}

export interface FreeCode {
  readonly promotionId: string;
  readonly code: string;
  readonly name: string;
}

/** Whose code a promotion is, or the partner's name put right. */
export function CampaignPartnerDialog({
  campaignId,
  partner,
  codes,
  csrfToken,
  onClose,
  onDone,
}: DialogProps & {
  readonly campaignId: string;
  readonly partner: CampaignPartner | null;
  /** The campaign's codes that belong to nobody yet. */
  readonly codes: readonly FreeCode[];
}) {
  const t = useTranslations('campaigns.links');
  const locale = useLocale();
  const change = useChange(csrfToken);
  const [name, setName] = useState(partner?.name ?? '');
  const [promotionId, setPromotionId] = useState(codes[0]?.promotionId ?? '');

  async function save() {
    const saved =
      partner === null
        ? await change.send('POST', campaignPartnersPath(campaignId), { promotionId, name })
        : await change.send('PATCH', partnerPath(partner.id), {
            expectedVersion: partner.version,
            name,
          });
    if (saved) onDone(name.trim());
  }

  return (
    <FormDialog
      title={partner === null ? t('new-partner') : t('rename-partner', { name: partner.name })}
      action={t(partner === null ? 'create-partner' : 'save')}
      change={change}
      fields={['name', 'code']}
      onClose={onClose}
      onSave={() => void save()}
    >
      {partner === null ? (
        <Select
          label={t('code.label')}
          help={t('code.help')}
          error={change.problem === 'code' ? t('problem.code') : undefined}
          value={promotionId}
          options={codes.map((one) => ({
            value: one.promotionId,
            label: partsText([one.code, one.name], locale),
          }))}
          onChange={(event) => setPromotionId(event.target.value)}
        />
      ) : null}
      <TextField
        label={t('name.label')}
        help={t('name.help')}
        error={change.problem === 'name' ? t('problem.name') : undefined}
        maxLength={MAX_PARTNER_NAME}
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
    </FormDialog>
  );
}

function RemoveDialog({
  name,
  path,
  title,
  body,
  inUse,
  csrfToken,
  onClose,
  onDone,
}: DialogProps & {
  readonly name: string;
  readonly path: string;
  readonly title: string;
  readonly body: string;
  /** Why one in use stays, and what to do instead. */
  readonly inUse: string;
}) {
  const t = useTranslations('campaigns.links');
  const td = useTranslations('campaigns.dialog');
  const { pending, problem, send } = useChange(csrfToken);
  const final = problem === 'changed' || problem === 'in-use';
  return (
    <ConfirmAction
      open
      level={2}
      title={title}
      body={<p>{body}</p>}
      rowName={name}
      confirmLabel={t('remove-action')}
      cancelLabel={td(final ? 'close' : 'cancel')}
      pending={pending}
      confirmDisabled={final}
      error={problem === null ? null : problem === 'in-use' ? inUse : t(`problem.${problem}`)}
      onConfirm={() => void send('DELETE', path).then((removed) => (removed ? onDone(name) : null))}
      onCancel={() => {
        if (!pending) onClose(final);
      }}
    />
  );
}

export function RemoveLinkDialog({ link, ...rest }: DialogProps & { readonly link: CampaignLink }) {
  const t = useTranslations('campaigns.links');
  return (
    <RemoveDialog
      name={link.label}
      path={`${linkPath(link.id)}?expectedVersion=${link.version}`}
      title={t('remove-title', { name: link.label })}
      body={t('remove-link-body')}
      inUse={t('problem.in-use')}
      {...rest}
    />
  );
}

export function RemovePartnerDialog({
  partner,
  ...rest
}: DialogProps & { readonly partner: CampaignPartner }) {
  const t = useTranslations('campaigns.links');
  return (
    <RemoveDialog
      name={partner.name}
      path={`${partnerPath(partner.id)}?expectedVersion=${partner.version}`}
      title={t('remove-title', { name: partner.name })}
      body={t('remove-partner-body')}
      inUse={t('partner-in-use')}
      {...rest}
    />
  );
}
