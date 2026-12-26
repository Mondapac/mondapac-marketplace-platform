import { getRequestConfig } from 'next-intl/server';
import { readPanelLanguage } from './panel-language.ts';

// The language is the user's own (panel-language.ts); English is shown in the Market's locale
// (PANEL_LOCALE, ADR-0033 decision 10).
export default getRequestConfig(async () => {
  const { locale, messages } = await readPanelLanguage();
  return { locale, messages };
});
