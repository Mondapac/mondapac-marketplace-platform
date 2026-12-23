import type { ReactNode } from 'react';
import { PREVIEW_FRAME_PATH, previewFrameSource } from '../../server/security-headers.ts';
import { PreviewFrameOrigin } from '../pages/page-preview.tsx';

/**
 * Gives the Preview window of the popup pages the one buyer-site origin the panel's
 * Content-Security-Policy lets a frame load (server side: it reads PANEL_STOREFRONT_ORIGIN).
 */
export function PopupPreviewFrame({ children }: { readonly children: ReactNode }) {
  return (
    <PreviewFrameOrigin
      origin={previewFrameSource(PREVIEW_FRAME_PATH, process.env['PANEL_STOREFRONT_ORIGIN'])}
    >
      {children}
    </PreviewFrameOrigin>
  );
}
