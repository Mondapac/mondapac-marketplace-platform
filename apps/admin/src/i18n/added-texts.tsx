'use client';

import { mergeMessages, type MessageTree } from '@mondapac/ui';
import {
  NextIntlClientProvider,
  useLocale,
  useMessages,
  type AbstractIntlMessages,
} from 'next-intl';
import { useMemo, type ReactNode } from 'react';

/** Adds the texts of a part of the panel to the ones the page around it already has. */
export function AddedTexts({
  messages,
  children,
}: {
  readonly messages: MessageTree;
  readonly children: ReactNode;
}) {
  const around = useMessages();
  const all = useMemo(
    () => mergeMessages(around, messages) as AbstractIntlMessages,
    [around, messages],
  );
  return (
    <NextIntlClientProvider locale={useLocale()} messages={all}>
      {children}
    </NextIntlClientProvider>
  );
}
