import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { NewPostButton } from '../../src/blog/editor/new-post-form.tsx';
import { PostEditor } from '../../src/blog/editor/post-editor.tsx';
import { POST_ID } from './api-stub.ts';

const view = new URLSearchParams(globalThis.location.search).get('view');
const fresh = globalThis.location.search.includes('fresh');

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {view === 'dialog' ? (
        <NewPostButton csrfToken="csrf-1" />
      ) : (
        <PostEditor
          postId={POST_ID}
          canEdit
          canReview
          canUploadMedia
          canCreateTag
          csrfToken="csrf-1"
          zone="Australia/Brisbane"
          start={fresh ? 'recipe' : undefined}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
