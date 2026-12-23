'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  SHOWCASES_API_PATH,
  detailPath,
  showcasePath,
  type ShowcaseConfig,
  showcaseModuleBody,
  type ShowcaseDetail,
} from '../showcases/showcase-types.ts';
import { convertModule, showcaseNameOf } from './convert-shelf.ts';
import type { PageDetail, Placement } from './page-types.ts';
import { newSwapProgress, swapModule, type SwapProgress, type SwapStep } from './swap-module.ts';
import type { usePageCommand } from './use-page-command.ts';

type Step = 'create' | 'save' | SwapStep;

/**
 * Convert a product shelf into a showcase: a draft showcase with the shelf's source, title and size
 * takes the shelf's place in the page draft. Buyers see no change until the showcase and the page
 * are both published. The steps run one after another; if one fails the earlier ones stay (a draft
 * showcase, or both modules on the page) and the dialog says which step stopped.
 */
export function ConvertToShowcaseDialog({
  page,
  pageRef,
  slot,
  placement,
  shelfName,
  csrfToken,
  command,
  onPage,
  onClose,
}: {
  readonly page: PageDetail;
  readonly pageRef: string;
  readonly slot: string;
  readonly placement: Placement;
  /** What the module is called in the editor, for the new showcase's name. */
  readonly shelfName: string;
  readonly csrfToken: string;
  readonly command: ReturnType<typeof usePageCommand>;
  readonly onPage: (page: PageDetail) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.pages.editor.convert');
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<Step | null>(null);
  const inFlight = useRef(false);
  /** What the tries so far have done, so another try carries on and makes nothing twice. */
  const progress = useRef<{
    showcaseId: string | null;
    base: ShowcaseConfig | null;
    saved: boolean;
    swap: SwapProgress;
  }>({ showcaseId: null, base: null, saved: false, swap: newSwapProgress() });
  const latestPage = useRef(page);
  latestPage.current = page;

  async function convert() {
    if (inFlight.current) return;
    const converted = convertModule(placement.module, placement.config);
    if (converted === null) return;
    inFlight.current = true;
    setPending(true);
    setFailed(null);
    const done = progress.current;
    const fail = (step: Step) => {
      setFailed(step);
      setPending(false);
      inFlight.current = false;
    };
    if (done.showcaseId === null) {
      const created = await callApi<ShowcaseDetail>(
        'POST',
        SHOWCASES_API_PATH,
        {
          internalName: showcaseNameOf(page.title, placement.config.title, shelfName),
          content: converted.content,
        },
        csrfToken,
      );
      if (!created.ok) return fail('create');
      // Kept at once, so another try never makes a second showcase.
      done.showcaseId = created.body.id;
      done.base = created.body.draft?.config ?? null;
    }
    const showcaseId = done.showcaseId;
    if (showcaseId === null) return fail('create');
    if (!done.saved) {
      if (done.base === null) return fail('create');
      const saved = await callApi<ShowcaseDetail>(
        'PUT',
        detailPath(showcaseId),
        {
          config: { ...done.base, ...converted.settings },
          chosen: converted.chosen,
          pinned: [],
          excluded: [],
        },
        csrfToken,
      );
      if (!saved.ok) return fail('save');
      done.saved = true;
    }
    const step = await swapModule({
      page: latestPage.current,
      pageRef,
      slot,
      placement,
      body: showcaseModuleBody(showcaseId),
      holds: (entry) => entry.module === 'showcase' && entry.config.showcaseId === showcaseId,
      command,
      onPage,
      progress: done.swap,
    });
    if (step !== null) return fail(step);
    inFlight.current = false;
    router.push(showcasePath(showcaseId));
  }

  return (
    <Dialog
      open
      title={t('title', { name: shelfName })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={() => void convert()}>
            {t('action')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0">{t(placement.module === 'category-circles' ? 'body-strip' : 'body')}</p>
        <p className="m-0 text-sm text-fg-muted">{t('note')}</p>
        {failed === null ? null : <Banner tone="critical">{t(`failed.${failed}`)}</Banner>}
      </div>
    </Dialog>
  );
}
