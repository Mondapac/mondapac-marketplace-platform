import { AuthLayout } from '@mondapac/ui';
import { platformLanguage } from '@mondapac/ui/languages';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { languageChoice, readPanelLanguage } from '../i18n/panel-language.ts';
import { panelConfig } from '../server/config.ts';
import { supportEmail } from '../server/support-email.ts';
import { SignInLanguage } from './sign-in-language.tsx';

/** The seller Auth template with the Market's name and support address (identity ux 3.1). */
export async function AuthFrame({ title, children }: { title: ReactNode; children: ReactNode }) {
  const t = await getTranslations();
  const config = panelConfig();
  const email = await supportEmail();
  // A preview shows its own language whatever is chosen here, so there is nothing to choose.
  const language = (await readPanelLanguage()).preview ? null : await languageChoice(null);
  return (
    <AuthLayout
      panel="seller"
      badge={t('identity.common.account-type.seller')}
      title={title}
      marketName={t('panel.market', { marketName: config.marketName })}
      supportLine={t('panel.support', { supportEmail: email })}
      {...(language === null
        ? {}
        : {
            language: (
              <SignInLanguage
                label={t('panel.language')}
                now={t('panel.language-now', {
                  language: platformLanguage(language.value)?.nativeName ?? language.value,
                })}
                {...language}
              />
            ),
          })}
      showcaseTitle={t('showcase.title')}
      showcaseCards={(['one', 'two', 'three'] as const).map((key) => ({
        name: t(`showcase.cards.${key}.name`),
        detail: t(`showcase.cards.${key}.detail`),
      }))}
    >
      {children}
    </AuthLayout>
  );
}
