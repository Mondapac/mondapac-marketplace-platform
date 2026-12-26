import 'server-only';
import { Toaster } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import type { ComponentProps } from 'react';
import { UserMenu } from '../auth/user-menu.tsx';
import { SellerHelpButton, SellerHelpPanel, SellerHelpProvider } from '../help/seller-help.tsx';
import { PanelKitWords } from '../i18n/kit-words.tsx';
import { SetupLayout } from '../setup/setup-layout.tsx';
import { PanelNavigationProgress } from '../shared/navigation-progress.tsx';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { accountMenuOf } from './account-menu.ts';
import type { SellerSession } from './session.ts';

/**
 * The page of a setup step: the whole screen, with the list of steps where the panel has its menu
 * (which holds almost nothing before the application is sent). The account page keeps the panel.
 */
export async function SetupFrame({
  session,
  children,
  ...layout
}: Omit<ComponentProps<typeof SetupLayout>, 'actions'> & { readonly session: SellerSession }) {
  const [t, menu] = await Promise.all([getTranslations('toast'), accountMenuOf(session)]);
  return (
    <PanelKitWords>
      <PanelNavigationProgress />
      <SellerHelpProvider>
        <SetupLayout
          {...layout}
          actions={
            <>
              <SellerHelpButton />
              <UserMenu {...menu} />
            </>
          }
        >
          <StepUpProvider>{children}</StepUpProvider>
        </SetupLayout>
        <SellerHelpPanel />
        <Toaster labels={{ region: t('region'), close: t('close') }} />
      </SellerHelpProvider>
    </PanelKitWords>
  );
}
