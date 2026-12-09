import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AiGatewayPanel } from '../../src/ai-gateway/ai-gateway-panel.tsx';
import {
  CAP_CODES,
  CAPABILITY_CODES,
  STOP_CODE,
  type GatewaySetting,
} from '../../src/ai-gateway/types.ts';
import { SellerAssistantSettingsPanel } from '../../src/settings/seller-assistant-settings-panel.tsx';
import type { SellerAssistantSettingsAnswer } from '../../src/settings/seller-assistant-types.ts';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// Scenarios: `off` (shipped defaults), `on` (switched on), `stepup` (save asks for the code),
// `error` (save fails), `conflict` (someone else saved first), `read` (view key only),
// `gateway` (AI gateway capability switches).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'off';
const enabled = scenario === 'on' || scenario === 'conflict';
const ANSWER: SellerAssistantSettingsAnswer = {
  version: enabled ? 3 : 0,
  settings: {
    enabled,
    userMessagesPer10Minutes: 10,
    sellerFilesPerHour: 10,
    liveChangeSetsPerSeller: 20,
    maxRowsPerFile: 2000,
    features: ['price-list', 'bulk-edit', 'today'],
    retention: '30-days',
  },
  lastChanged: enabled
    ? { at: '2026-12-07T09:00:00.000Z', byDisplayName: 'Sara K.', byKind: 'member' }
    : null,
};
const FRESH = {
  ...ANSWER,
  version: 4,
  settings: { ...ANSWER.settings, userMessagesPer10Minutes: 6 },
};
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method ?? 'GET';
  if (url.includes('history')) return json({ history: [] });
  if (method === 'PUT') {
    if (scenario === 'stepup')
      return json(
        {
          statusCode: 403,
          code: 'second-factor.required',
          details: { actionKey: 'assistant.seller-settings.change' },
        },
        403,
      );
    if (scenario === 'conflict') return json({ statusCode: 409, code: 'assistant.conflict' }, 409);
    return json({ statusCode: 500, code: 'internal' }, 500);
  }
  return json(scenario === 'conflict' ? FRESH : ANSWER);
};

const GATEWAY: GatewaySetting[] = [STOP_CODE, ...CAP_CODES, ...CAPABILITY_CODES].map((code) => ({
  code,
  value: code === STOP_CODE ? 'off' : code.startsWith('ai-cap-') ? 'none' : 'on',
  version: 0,
  updatedAt: null,
}));

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <StepUpProvider>
      <div className="mx-auto max-w-6xl p-4">
        {scenario === 'gateway' ? (
          <AiGatewayPanel initial={GATEWAY} canManage csrfToken="tok" />
        ) : (
          <SellerAssistantSettingsPanel
            initial={ANSWER}
            canManage={scenario !== 'read'}
            csrfToken="tok"
          />
        )}
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
