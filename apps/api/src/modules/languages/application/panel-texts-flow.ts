import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { signInKeyPrefixes } from '../domain/panel-sign-in';
import { PANEL_DEFAULT_LANGUAGE, panelKind, type PanelSurface } from '../domain/surfaces';
import { supportedLanguage } from '../domain/supported-languages';
import type { PanelLanguagesDependencies } from './panel-languages-dependencies';
import { CATALOGUE_BATCH_WINDOW_MS, type TranslationCatalogueView } from './translations-flow';

// What a panel reads (ADR-0068 decision 3): the Reviewed texts of a language that is published on that
// panel, with the version of that panel's texts. The whole of it is for the panel's signed-in users;
// anyone may read the closed list of `domain/panel-sign-in.ts`.

type PanelTextsDependencies = Pick<
  PanelLanguagesDependencies,
  'unitOfWork' | 'panels' | 'translations' | 'clock'
>;

/** The panel of a signed-in reader: their own, never one a request names. */
export function ownPanel(context: CallContext): PanelSurface | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated') return null;
  if (actor.population === 'admin') return 'admin-panel';
  return actor.population === 'seller' ? 'seller-panel' : null;
}

/** Runs `texts` for a language published on the panel, with the settled version of its texts. */
async function read<T>(
  deps: PanelTextsDependencies,
  context: CallContext,
  surface: PanelSurface,
  rawLanguage: unknown,
  texts: (language: string, version: number) => Promise<T>,
): Promise<T | null> {
  const language = supportedLanguage(rawLanguage)?.code ?? PANEL_DEFAULT_LANGUAGE;
  if (language === PANEL_DEFAULT_LANGUAGE) return null;
  const unit = await deps.unitOfWork.run<T | null, never>(context.market, async () => {
    const row = await deps.panels.find(context.market, language, surface);
    if (row?.state !== 'published') return ok(null);
    const version = await deps.translations.settleVersion(
      context.market,
      language,
      surface,
      deps.clock.now(),
      CATALOGUE_BATCH_WINDOW_MS,
    );
    return ok(await texts(language, version));
  });
  return unit.ok ? unit.value : null;
}

/**
 * The Reviewed texts of a language published on the panel, or null for English (its texts are code)
 * and a language that is not published there: the reader then sees English. With `signInOnly`, the
 * texts of the pages before sign-in and nothing else.
 */
export function readPanelTexts(
  deps: PanelTextsDependencies,
  context: CallContext,
  surface: PanelSurface,
  input: { readonly language?: unknown },
  signInOnly: boolean,
): Promise<TranslationCatalogueView | null> {
  const kind = panelKind(surface);
  return read(deps, context, surface, input?.language, async (language, version) => ({
    language,
    version,
    messages: Object.fromEntries(
      await deps.translations.panelTexts(
        context.market,
        language,
        kind,
        signInOnly ? signInKeyPrefixes(kind) : null,
      ),
    ),
    follows: {},
  }));
}

/** The version of a panel's texts alone: the cheap read before the texts. */
export function readPanelTextsVersion(
  deps: PanelTextsDependencies,
  context: CallContext,
  surface: PanelSurface,
  input: { readonly language?: unknown },
): Promise<{ readonly language: string; readonly version: number } | null> {
  return read(deps, context, surface, input?.language, (language, version) =>
    Promise.resolve({ language, version }),
  );
}
