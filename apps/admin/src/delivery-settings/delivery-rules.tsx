'use client';

import { useTranslations } from 'next-intl';
import type { LimitWords } from '../limits/types.ts';
import { useLimits, type LimitsParts } from '../limits/use-limits.tsx';
import { DeliverySettingsPanel } from './delivery-settings-panel.tsx';
import {
  DELIVERY_LIMIT_ACTIONS,
  DELIVERY_LIMITS_PATH,
  MINIMUM_ORDER_LIMIT_ACTIONS,
  MINIMUM_ORDER_LIMIT_PATH,
  type DeliverySettings,
} from './types.ts';

interface Props {
  readonly initial: DeliverySettings;
  readonly canManage: boolean;
  /** The highest minimum order belongs to another module, with a key of its own to see and to change. */
  readonly canSeeMinimumOrder: boolean;
  readonly canManageMinimumOrder: boolean;
  readonly csrfToken: string;
}

function useWords(area: 'limits' | 'minimum-order') {
  const t = useTranslations(`deliverySettings.${area}`);
  return {
    title: t('title'),
    description: t('description'),
    wordsOf: (setting: string): LimitWords =>
      // A limit this panel does not know yet is shown by its code, never hidden.
      t.has(`setting.${setting}.name`)
        ? { name: t(`setting.${setting}.name`), help: t(`setting.${setting}.help`) }
        : { name: setting, help: '' },
  };
}

/** Settings > Delivery rules: the delivery settings, the limits for fleets and the highest minimum order. */
export function DeliveryRules(props: Props) {
  const fleets = useLimits({
    ...useWords('limits'),
    path: DELIVERY_LIMITS_PATH,
    actions: DELIVERY_LIMIT_ACTIONS,
    canManage: props.canManage,
    csrfToken: props.csrfToken,
  });
  return props.canSeeMinimumOrder ? (
    <WithMinimumOrder {...props} fleets={fleets} />
  ) : (
    <DeliverySettingsPanel {...settingsOf(props)} limits={[fleets]} />
  );
}

/** A component of its own: an admin who may not see this limit makes no call for it. */
function WithMinimumOrder({ fleets, ...props }: Props & { readonly fleets: LimitsParts }) {
  const minimumOrder = useLimits({
    ...useWords('minimum-order'),
    path: MINIMUM_ORDER_LIMIT_PATH,
    actions: MINIMUM_ORDER_LIMIT_ACTIONS,
    canManage: props.canManageMinimumOrder,
    csrfToken: props.csrfToken,
  });
  return <DeliverySettingsPanel {...settingsOf(props)} limits={[fleets, minimumOrder]} />;
}

const settingsOf = ({ initial, canManage, csrfToken }: Props) => ({
  initial,
  canManage,
  csrfToken,
});
