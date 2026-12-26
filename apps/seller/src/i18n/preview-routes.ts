import 'server-only';
import type { PreviewHost, PreviewPost } from '@mondapac/panel-server/language-preview';
import { headers } from 'next/headers';
import { panelHostFor } from '../server/bff.ts';
import { panelConfig } from '../server/config.ts';
import { serverCall } from '../server/server-fetch.ts';

/** What the two preview routes need: the host the panel was asked for, and a way to the API. */
export async function previewHost(): Promise<PreviewHost | undefined> {
  return panelHostFor(panelConfig(), (await headers()).get('host'));
}

export const previewPost: PreviewPost = (step, body, own) =>
  serverCall(`languages/seller/preview/${step}`, {
    anonymous: true,
    post: body,
    headers: own,
    timeoutMs: 5_000,
  });
