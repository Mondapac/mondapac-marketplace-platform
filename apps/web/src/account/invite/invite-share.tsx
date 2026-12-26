'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Icon } from '../../icons/icon.tsx';
import type { FriendOffer } from '../../invite/friend-offer.ts';
import { useInviteWords } from '../../invite/use-invite-words.ts';
import { qrPng, ShareQr } from '../../seller/share-qr.tsx';

/**
 * The buyer's link, code and QR code. They share it themselves: the platform writes to nobody they
 * name, so it asks for no friend's address or number.
 */
export function InviteShare({
  code,
  friend,
}: {
  readonly code: string;
  readonly friend: FriendOffer;
}) {
  const t = useTranslations('account.invite');
  const shop = useTranslations('seller');
  const store = useTranslations('store')('title');
  const { worthOf } = useInviteWords();
  const [origin, setOrigin] = useState('');
  const [canShare, setCanShare] = useState(false);
  const [said, setSaid] = useState<'link' | 'code' | 'failed' | null>(null);
  // The site's own address and the share sheet exist only in the browser.
  useEffect(() => {
    setOrigin(window.location.origin);
    setCanShare(typeof navigator.share === 'function');
  }, []);

  const path = `/invite/friend/${code}`;
  const url = origin === '' ? '' : `${origin}${path}`;
  // Read at the click: a tap before the page has set `origin` must not send a message without a link.
  const linkNow = () => `${window.location.origin}${path}`;
  const message = t(friend.reward.total.amount === 0 ? 'message-points' : 'message', {
    store,
    amount: worthOf(friend.reward),
  });
  const copy = (what: 'link' | 'code') => {
    setSaid(null);
    const written = navigator.clipboard?.writeText(what === 'link' ? linkNow() : code);
    if (written === undefined) return setSaid('failed');
    written.then(
      () => setSaid(what),
      () => setSaid('failed'),
    );
  };
  // Buttons, not links: an analytics tag may report the address of a link that leaves the site, and
  // these hold the buyer's code.
  const text = () => encodeURIComponent(`${message} ${linkNow()}`);
  const whatsapp = () =>
    window.open(`https://wa.me/?text=${text()}`, '_blank', 'noopener,noreferrer');
  const email = () =>
    window.open(
      `mailto:?subject=${encodeURIComponent(t('subject', { store }))}&body=${text()}`,
      '_self',
    );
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
        <p className={said === 'failed' ? 'rw-err' : 'rw-added'} role="status">
          {said === null ? null : t(`said.${said}`)}
        </p>
        <div className="ac-acts">
          <button type="button" className="btn ghost" onClick={whatsapp}>
            <Icon name="chat" />
            {shop('whatsapp')}
          </button>
          <button type="button" className="btn ghost" onClick={email}>
            <Icon name="mail" />
            {shop('email')}
          </button>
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
