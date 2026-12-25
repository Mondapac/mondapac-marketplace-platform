'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Icon } from '../../icons/icon.tsx';
import { useInviteWords } from '../../invite/use-invite-words.ts';
import { qrPng, ShareQr } from '../../seller/share-qr.tsx';
import type { MyInvites } from './invite-api.ts';

/**
 * The buyer's link, code and QR code. They share it themselves: the platform writes to nobody they
 * name, so it asks for no friend's address or number.
 */
export function InviteShare({ invites: { code, friend } }: { readonly invites: MyInvites }) {
  const t = useTranslations('account.invite');
  const shop = useTranslations('seller');
  const store = useTranslations('store')('title');
  const { moneyOf } = useInviteWords();
  const [origin, setOrigin] = useState('');
  const [canShare, setCanShare] = useState(false);
  const [said, setSaid] = useState<'link' | 'code' | 'failed' | null>(null);
  // The site's own address and the share sheet exist only in the browser.
  useEffect(() => {
    setOrigin(window.location.origin);
    setCanShare(typeof navigator.share === 'function');
  }, []);

  const url = origin === '' ? '' : `${origin}/invite/friend/${code}`;
  const message = t('message', { store, amount: moneyOf(friend.reward.total) });
  const copy = (what: 'link' | 'code') => {
    setSaid(null);
    const written = navigator.clipboard?.writeText(what === 'link' ? url : code);
    if (written === undefined) return setSaid('failed');
    written.then(
      () => setSaid(what),
      () => setSaid('failed'),
    );
  };
  const download = () => {
    void qrPng(url).then((blob) => {
      if (blob === null) return;
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = 'invite-qr.png';
      link.click();
      URL.revokeObjectURL(href);
    });
  };
  return (
    <div className="invs">
      <div className="invs-main">
        <label htmlFor="invs-link">{t('link')}</label>
        <div className="invs-row">
          <input
            id="invs-link"
            readOnly
            dir="ltr"
            value={url}
            onFocus={(event) => event.target.select()}
          />
          <button type="button" className="btn" onClick={() => copy('link')}>
            <Icon name={said === 'link' ? 'check' : 'copy'} />
            {t('copy-link')}
          </button>
        </div>
        <p className="invs-code">
          <span>{t('code')}</span> <b dir="ltr">{code}</b>
          <button type="button" className="lnk" onClick={() => copy('code')}>
            {t('copy-code')}
          </button>
        </p>
        <p className="rw-added" role="status">
          {said === null ? null : t(`said.${said}`)}
        </p>
        <div className="ac-acts">
          <a
            className="btn ghost"
            href={`https://wa.me/?text=${encodeURIComponent(`${message} ${url}`)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="chat" />
            {shop('whatsapp')}
          </a>
          <a
            className="btn ghost"
            href={`mailto:?subject=${encodeURIComponent(t('subject', { store }))}&body=${encodeURIComponent(`${message} ${url}`)}`}
          >
            <Icon name="mail" />
            {shop('email')}
          </a>
          {canShare ? (
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                void navigator.share({ title: store, text: message, url }).catch(() => undefined)
              }
            >
              <Icon name="share" />
              {shop('more-options')}
            </button>
          ) : null}
        </div>
      </div>
      {url === '' ? null : (
        <div className="invs-qr">
          <ShareQr text={url} label={t('qr')} pixels={148} />
          <button type="button" className="lnk" onClick={download}>
            {shop('download-qr')}
          </button>
        </div>
      )}
    </div>
  );
}
