/* eslint-disable no-restricted-syntax -- the sample photo is drawn with plain colours; it is a picture, not panel UI */
import { NextIntlClientProvider } from 'next-intl';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PhotoCaptureDialog } from '../../src/catalog/photo-capture-dialog.tsx';
import { PhotoEditDialog } from '../../src/catalog/photo-edit-dialog.tsx';

// A stand-in page that opens the "Adjust photo" dialog (photo studio 4a) on a drawn sample photo.

async function samplePhoto(): Promise<File> {
  const poor = new URLSearchParams(location.search).get('photo') === 'poor';
  const canvas = document.createElement('canvas');
  canvas.width = poor ? 420 : 1600;
  canvas.height = poor ? 280 : 1000;
  const c = canvas.getContext('2d')!;
  c.fillStyle = poor ? '#15110e' : '#e9e3d6';
  c.fillRect(0, 0, canvas.width, canvas.height);
  if (poor) c.scale(420 / 1600, 280 / 1000);
  c.fillStyle = '#b8472c';
  c.fillRect(560, 160, 480, 700);
  c.fillStyle = '#f4efe4';
  c.fillRect(600, 360, 400, 260);
  c.fillStyle = '#333';
  c.font = '64px sans-serif';
  c.fillText('DATES', 660, 500);
  const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.9));
  return new File([blob], 'dates.jpg', { type: 'image/jpeg' });
}

function Page() {
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    void samplePhoto().then(setFile);
  }, []);
  const capture = new URLSearchParams(location.search).get('view') === 'capture';
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <main className="p-6">
        <h1 className="text-xl font-semibold">Photos</h1>
        {capture ? <PhotoCaptureDialog onTaken={() => {}} onCancel={() => {}} /> : null}
        {capture || file === null ? null : (
          <PhotoEditDialog
            file={file}
            position={1}
            total={3}
            onSend={() => {}}
            onSkip={() => {}}
            onCancel={() => {}}
            onUnreadable={() => {}}
          />
        )}
      </main>
    </NextIntlClientProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
