'use client';

import { Banner, Button, Dialog, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import {
  API_BRANDS,
  UNLINKED_PATH,
  brandPath,
  type BrandRow,
  type RestoreAnswer,
} from './types.ts';
import { useBrandCall } from './use-brand-call.ts';

/** Same letters whatever the case: whether a refused name is the other brand's own name. */
const sameName = (a: string, b: string): boolean =>
  a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

/**
 * «Restore…» of an archived brand (never of a merged one: only Undo brings that back). It says
 * where the brand goes (live again, or back to Proposed when it was never approved). A refusal
 * because another brand took the name or a spelling names that brand and links to it. The success
 * toast counts the typed names that wait under Unlinked names, with Open.
 */
export function BrandRestoreDialog({
  brand,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly brand: BrandRow;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('brands.restore');
  const tr = useTranslations();
  const call = useBrandCall(csrfToken);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const proposal = brand.proposedBySellerId !== null && brand.approvedBy === null;
  const { problem } = call;

  async function confirm() {
    const answer = await call.run<RestoreAnswer>('POST', `${API_BRANDS}/${brand.id}/restore`, {
      version: brand.version,
    });
    if (!answer.ok) return;
    const { names } = answer.body.unlinked;
    const back = t(answer.body.brand.status === 'draft' ? 'done-proposed' : 'done', {
      name: brand.name,
    });
    if (names === 0) toast.success(back);
    else {
      toast.success(`${back} ${t('done-names', { count: names })}`, {
        action: { label: t('open'), onClick: () => window.location.assign(UNLINKED_PATH) },
      });
    }
    onDone();
  }

  const [other] = problem?.others ?? [];
  const taken = problem?.alias ?? null;
  return (
    <Dialog
      open
      title={t('title', { name: brand.name })}
      onClose={() => {
        if (!call.pending) onClose();
      }}
      initialFocus={cancelRef}
      actions={
        <>
          <Button ref={cancelRef} variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onStale}>{tr('brands.page.reload')}</Button>
          ) : (
            <Button loading={call.pending} disabled={call.pending} onClick={() => void confirm()}>
              {t('yes')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null ? null : taken !== null && other !== undefined ? (
          <Banner tone="critical" title={t('refused')}>
            <p className="m-0">
              {t.rich(sameName(taken, other.name) ? 'taken-name' : 'taken-spelling', {
                taken,
                other: other.name,
                link: (chunks) => (
                  <a className="text-link underline" href={brandPath(other.id)}>
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </Banner>
        ) : (
          <Banner tone="critical">{tr(problem.key)}</Banner>
        )}
        {/* Under «Can't restore» a promise of what Restore brings back would contradict it. */}
        {taken !== null ? null : (
          <>
            <p className="m-0">{t(proposal ? 'body-proposed' : 'body', { name: brand.name })}</p>
            <p className="m-0">{t('products')}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
