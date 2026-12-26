'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../form/button.tsx';
import { Icon } from '../icon/icon.tsx';
import { AiWriterModal, type InsertMode } from './ai-writer-modal.tsx';
import {
  loadWriterStatus,
  requestDraft,
  type WriterCall,
  type WriterRequest,
  type WriterStatus,
} from './writer-api.ts';
import {
  WRITER_COPY,
  type WriterCopy,
  clampCategory,
  clampDetails,
  clampTitle,
  type WriterDetail,
} from './writer-copy.ts';

export interface DescriptionWriterProps {
  /** The panel's `callApi`. */
  readonly call: WriterCall;
  /** `catalog/own/description-writer` (seller) or `catalog/admin/description-writer` (admin). */
  readonly base: string;
  readonly csrfToken: string;
  /**
   * The product the description is for, or null on an Add page before the first Save draft: the
   * button is then shown disabled with "Save the draft first", because the server keeps each draft's
   * fingerprints with the product so that the reviewer sees whether the text came from AI.
   */
  readonly productId: string | null;
  readonly title: string;
  /** The category label the form shows (a path such as "Pantry › Rice"). */
  readonly category: string;
  readonly details: readonly WriterDetail[];
  /** The description as it is now. */
  readonly current: string;
  /** Puts the new description into the field; the caller marks the form as edited. */
  readonly onText: (next: string) => void;
  /** The writer's words; English without it. */
  readonly copy?: WriterCopy;
}

/** What the description becomes: the draft, or the draft after the text that is there. */
export function mergeDraft(current: string, draft: string, mode: InsertMode): string {
  if (mode === 'replace' || current.trim() === '') return draft;
  return `${current.replace(/\s+$/, '')}\n\n${draft}`;
}

/**
 * The "Write with AI" button for the end of the description field's head, and its modal. It asks
 * the API whether the writer is on and renders nothing when it is not (or when the answer fails).
 */
export function DescriptionWriter(props: DescriptionWriterProps) {
  const { call, base, csrfToken, copy: C = WRITER_COPY } = props;
  const [status, setStatus] = useState<WriterStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void loadWriterStatus(call, base, controller.signal).then((read) => {
      if (!controller.signal.aborted) setStatus(read);
    });
    return () => controller.abort();
  }, [call, base]);

  if (status === null || !status.available) return null;

  const { productId } = props;
  if (productId === null) {
    // A disabled button takes no focus and shows no tooltip on touch: the reason is visible text.
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span id="description-writer-save-first" className="text-xs text-fg-muted">
          {C.saveFirst} {C.saveFirstNote}
        </span>
        <Button
          variant="secondary"
          className="h-(--mp-size-control-sm) text-sm"
          disabled
          aria-describedby="description-writer-save-first"
        >
          <Icon name="zap" className="me-1.5" />
          {C.button}
        </Button>
      </span>
    );
  }

  const generate = (request: WriterRequest, signal: AbortSignal) =>
    requestDraft(call, base, csrfToken, request, signal, productId);

  return (
    <>
      <Button
        variant="secondary"
        className="h-(--mp-size-control-sm) text-sm"
        disabled={writing}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="zap" className="me-1.5" />
        {writing ? C.buttonBusy : C.button}
      </Button>
      {createPortal(
        <AiWriterModal
          open={open}
          onClose={() => setOpen(false)}
          formTitle={clampTitle(props.title)}
          formCategory={clampCategory(props.category)}
          formDetails={clampDetails(props.details)}
          hasText={props.current.trim() !== ''}
          resetZone={status.resetZone}
          generate={generate}
          copy={C}
          onWriting={setWriting}
          onOff={() => setStatus({ available: false, resetZone: status.resetZone })}
          onUse={(text, mode) => {
            props.onText(mergeDraft(props.current, text, mode));
            setOpen(false);
          }}
        />,
        document.body,
      )}
    </>
  );
}
