'use client';

import { Button, ConfirmAction, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'product.not-a-draft': 'not-a-draft',
  'product.not-found': 'not-found',
  'conflict.stale': 'stale',
  'seller.not-eligible': 'not-eligible',
  'access.denied': 'denied',
  'request.throttled': 'throttled',
};

const errorOf = (failure: ApiFailure): string =>
  `error.${BY_CODE[failure.code] ?? (failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown')}`;

/** Deletes a product that was never sent for review, with its offer and photos; it asks first. */
export function DeleteDraftProduct({
  productId,
  name,
  csrfToken,
  disabled,
  onDeleted,
}: {
  readonly productId: string;
  readonly name: string;
  readonly csrfToken: string;
  readonly disabled: boolean;
  /** Runs before the page is left for the product list. */
  readonly onDeleted: () => void;
}) {
  const t = useTranslations('catalog.edit.delete');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  async function remove() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<{ readonly productId: string }>(
      'DELETE',
      `catalog/seller/products/${productId}`,
      undefined,
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      else setProblem(errorOf(result.failure));
      return;
    }
    setOpen(false);
    toast.flash('success', t('done'));
    onDeleted();
    router.replace('/products');
  }

  return (
    <div>
      <Button
        variant="destructive"
        disabled={disabled}
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('button')}
      </Button>
      <ConfirmAction
        open={open}
        level={2}
        title={t('title', { name })}
        body={t('body')}
        rowName=""
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        pending={pending}
        error={problem === null ? null : t(problem)}
        onConfirm={() => void remove()}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}
