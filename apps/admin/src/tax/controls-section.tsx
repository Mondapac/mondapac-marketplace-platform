'use client';

import {
  Badge,
  Button,
  ConfirmAction,
  SettingRow,
  SettingsSection,
  SettingSwitch,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import { ApproveDialog, ControlDialog } from './control-dialogs.tsx';
import { blockedText, isOutdated } from './errors.ts';
import { settingOf } from './settings-form.ts';
import {
  DAYS_CODE,
  SECOND_ADMIN_CODE,
  TAX_PROPOSALS_PATH,
  type TaxControlCode,
  type TaxProposal,
  type TaxSettings,
} from './settings-types.ts';
import { useTaxCall } from './use-tax-call.ts';

const CONTROLS_ID = 'tax-controls';
const WAITING_ID = 'tax-changes-that-wait';

export type ControlOpen =
  | { readonly kind: 'change'; readonly code: TaxControlCode }
  | { readonly kind: 'approve' | 'withdraw'; readonly proposal: TaxProposal };

/** The names and values of the two controls in words. */
function useControlWords() {
  const t = useTranslations('tax-settings');
  return {
    nameOf: (code: TaxControlCode) => t(code === DAYS_CODE ? 'days.label' : 'second.label'),
    wordOf: (code: TaxControlCode, value: string) =>
      code === DAYS_CODE
        ? t('days.value', { count: Number(value) })
        : t(value === 'off' ? 'second.off' : 'second.on'),
  };
}

/**
 * The two settings that guard a tax decision: they are changed by a proposal, a reason and a two-step
 * code, never by the Save bar. The proposals that wait stand below them.
 */
export function ControlsSection({
  settings,
  canManage,
  onOpen,
}: {
  readonly settings: TaxSettings;
  readonly canManage: boolean;
  readonly onOpen: (open: ControlOpen) => void;
}) {
  const t = useTranslations('tax-settings');
  const errors = useTranslations('tax.error');
  const format = usePanelFormat();
  const days = settingOf(settings, DAYS_CODE);
  const second = settingOf(settings, SECOND_ADMIN_CODE);
  const required = second.value !== 'off';
  const { nameOf, wordOf } = useControlWords();

  return (
    <>
      <div
        id={CONTROLS_ID}
        role="group"
        aria-label={t('controls.title')}
        tabIndex={-1}
        className="outline-none"
      >
        <SettingsSection title={t('controls.title')} description={t('controls.about')}>
          <SettingRow
            settingId="tax-second-admin"
            label={t('second.label')}
            help={t(required ? 'second.help-on' : 'second.help-off')}
            disabled={!canManage}
          >
            <SettingSwitch
              checked={required}
              onCheckedChange={() => onOpen({ kind: 'change', code: SECOND_ADMIN_CODE })}
            />
          </SettingRow>
          <SettingRow
            settingId="tax-difference-days"
            label={t('days.label')}
            help={t('days.help')}
            plain
          >
            <div className="flex min-h-11 flex-wrap items-center gap-4">
              <span className="tabular-nums">{wordOf(DAYS_CODE, days.value)}</span>
              {canManage ? (
                <Button
                  variant="secondary"
                  aria-label={t('days.change-label')}
                  onClick={() => onOpen({ kind: 'change', code: DAYS_CODE })}
                >
                  {t('days.change')}
                </Button>
              ) : null}
            </div>
          </SettingRow>
        </SettingsSection>
      </div>
      {settings.proposals.length === 0 ? null : (
        <div
          id={WAITING_ID}
          role="group"
          aria-label={t('waiting.title')}
          tabIndex={-1}
          className="outline-none"
        >
          <SettingsSection title={t('waiting.title')} description={t('waiting.about')}>
            <ul className="m-0 list-none p-0">
              {settings.proposals.map((proposal) => {
                const name = nameOf(proposal.code);
                const to = wordOf(proposal.code, proposal.value);
                return (
                  <li
                    key={proposal.id}
                    className="flex flex-col gap-3 border-b border-line-row px-5 py-4 last:border-b-0"
                  >
                    <div className="flex flex-col gap-0.5 wrap-anywhere">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="m-0 text-sm font-medium text-fg">
                          {t('waiting.change', { name, to })}
                        </h3>
                        <Badge tone="attention">{t('waiting.state')}</Badge>
                      </div>
                      <p className="m-0 text-sm text-fg-muted">
                        <bdi>{proposal.proposedBy ?? t('waiting.unknown-admin')}</bdi>,{' '}
                        {format.dateTime(new Date(proposal.proposedAt), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                      <p className="m-0 text-sm">
                        {t('approve.reason')} <bdi>{proposal.reason}</bdi>
                      </p>
                      {proposal.stale ? (
                        <p className="m-0 text-sm text-fg-muted">{t('waiting.stale')}</p>
                      ) : canManage && proposal.blockedBy !== null ? (
                        <p className="m-0 text-sm text-fg-muted">
                          {errors(blockedText(proposal.blockedBy))}
                        </p>
                      ) : null}
                    </div>
                    {canManage ? (
                      <div className="flex flex-wrap gap-2">
                        {proposal.stale || proposal.blockedBy !== null ? null : (
                          <Button
                            aria-label={t('waiting.approve-label', { name, to })}
                            onClick={() => onOpen({ kind: 'approve', proposal })}
                          >
                            {t('waiting.approve')}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          aria-label={t('waiting.withdraw-label', { name, to })}
                          onClick={() => onOpen({ kind: 'withdraw', proposal })}
                        >
                          {t('waiting.withdraw')}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </SettingsSection>
        </div>
      )}
    </>
  );
}

/** The row that was decided is gone, and with it the focus: it goes to its section. */
function focusSection(): void {
  // The list is drawn from the new answer first.
  setTimeout(() => {
    (document.getElementById(WAITING_ID) ?? document.getElementById(CONTROLS_ID))?.focus();
  });
}

/** The dialog that is open for a control; it stands outside the page's form. */
export function ControlsDialogs({
  open,
  settings,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly open: ControlOpen | null;
  readonly settings: TaxSettings;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<TaxSettings | null>;
}) {
  const t = useTranslations('tax-settings');
  const errors = useTranslations('tax.error');
  const { nameOf, wordOf } = useControlWords();
  const { send, pending, problem, clear } = useTaxCall(csrfToken);
  const required = settingOf(settings, SECOND_ADMIN_CODE).value !== 'off';
  const close = () => {
    onClose();
    clear();
  };

  async function withdraw(proposal: TaxProposal) {
    const path = `${TAX_PROPOSALS_PATH}/${encodeURIComponent(proposal.id)}/withdraw`;
    if ((await send('POST', path, {})) === null) return;
    close();
    toast.success(t('waiting.withdrawn'));
    await onReload();
    focusSection();
  }

  const changing = open?.kind === 'change' ? settingOf(settings, open.code) : null;
  return (
    <>
      {open?.kind === 'change' && changing !== null ? (
        <ControlDialog
          code={open.code}
          value={changing.value}
          version={changing.version}
          required={required}
          secondAdmins={settings.secondAdmins}
          csrfToken={csrfToken}
          onClose={close}
          onReload={onReload}
        />
      ) : null}
      {open?.kind === 'approve' ? (
        <ApproveDialog
          proposal={open.proposal}
          name={nameOf(open.proposal.code)}
          from={wordOf(open.proposal.code, settingOf(settings, open.proposal.code).value)}
          to={wordOf(open.proposal.code, open.proposal.value)}
          csrfToken={csrfToken}
          onClose={close}
          onReload={onReload}
          onDone={focusSection}
        />
      ) : null}
      {open?.kind === 'withdraw' ? (
        <ConfirmAction
          open
          level={2}
          title={t('waiting.withdraw-title')}
          body={t('waiting.withdraw-body', {
            name: nameOf(open.proposal.code),
            to: wordOf(open.proposal.code, open.proposal.value),
          })}
          rowName={nameOf(open.proposal.code)}
          confirmLabel={t('waiting.withdraw')}
          cancelLabel={t('waiting.keep')}
          pending={pending}
          error={problem === null ? undefined : errors(problem)}
          onConfirm={() => void withdraw(open.proposal)}
          onCancel={() => {
            const old = isOutdated(problem);
            close();
            if (old) void onReload();
          }}
        />
      ) : null}
    </>
  );
}
