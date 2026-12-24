'use client';

import { Badge } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ProgramStatus } from './types.ts';

export function ProgramStatusBadge({ status }: { readonly status: ProgramStatus }) {
  const t = useTranslations('memberships.builder');
  return (
    <Badge tone={status === 'on' ? 'success' : 'neutral'}>
      {status === 'retired' ? t('status.retired') : t(status)}
    </Badge>
  );
}
