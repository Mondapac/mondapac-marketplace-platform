import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { MemoryObjectStore } from '../../../platform/storage/disk-object-store';
import { isValidObjectKey } from '../../../platform/storage/object-store';
import { ObjectImportFileStore } from './object-import-file-store';
import { importPhotoKey, ObjectImportPhotoStore } from './object-import-photo-store';

// The pictures of an import's photo step (photo studio phase 3h): keys from ids and a hash only,
// the picture of a name apart from every other job's, and the delete of a job's file taking its whole
// folder of pictures with it (a discard, a replaced check and the purge call only that delete).

const market = testMarketContext('AU', 'default');
const idOf = (n: number): Id<'PlatformImport'> => {
  const parsed = parseId<'PlatformImport'>(
    `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`,
  );
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

describe('import photo keys and the file delete', () => {
  it('builds a valid key from ids and a hash, never from the name', () => {
    const key = importPhotoKey(market, idOf(1), '../../etc/passwd');
    expect(isValidObjectKey(key)).toBe(true);
    expect(key).not.toContain('passwd');
    expect(key).toMatch(/^catalog\/import-photos\/AU\/[0-9a-f-]{36}\/[0-9a-f]{64}$/);
    expect(importPhotoKey(market, idOf(1), 'a.jpg')).not.toBe(
      importPhotoKey(market, idOf(1), 'b.jpg'),
    );
    expect(importPhotoKey(market, idOf(1), 'a.jpg')).not.toBe(
      importPhotoKey(market, idOf(2), 'a.jpg'),
    );
  });

  it('puts, gets and deletes one picture', async () => {
    const photos = new ObjectImportPhotoStore(new MemoryObjectStore());
    await photos.put(market, idOf(1), 'a.jpg', Buffer.from('x'));
    expect((await photos.get(market, idOf(1), 'a.jpg'))?.toString()).toBe('x');
    expect(await photos.get(market, idOf(2), 'a.jpg')).toBeNull();
    await photos.delete(market, idOf(1), 'a.jpg');
    expect(await photos.get(market, idOf(1), 'a.jpg')).toBeNull();
  });

  it("deleting a job's file removes the file and every picture of that job only", async () => {
    const store = new MemoryObjectStore();
    const files = new ObjectImportFileStore(store);
    const photos = new ObjectImportPhotoStore(store);
    const mine = files.keyOf(market, idOf(1));
    const theirs = files.keyOf(market, idOf(2));
    await files.put(mine, Buffer.from('csv'));
    await files.put(theirs, Buffer.from('csv'));
    // More than one listing page of pictures for the first job.
    for (let i = 0; i < 450; i += 1)
      await photos.put(market, idOf(1), `p${i}.jpg`, Buffer.from('x'));
    await photos.put(market, idOf(2), 'p0.jpg', Buffer.from('y'));

    await files.delete(mine);

    expect(await files.get(mine)).toBeNull();
    expect(await photos.get(market, idOf(1), 'p0.jpg')).toBeNull();
    expect(await photos.get(market, idOf(1), 'p449.jpg')).toBeNull();
    expect((await photos.get(market, idOf(2), 'p0.jpg'))?.toString()).toBe('y');
    expect((await files.get(theirs))?.toString()).toBe('csv');
  });

  it('a file with no pictures deletes as before', async () => {
    const files = new ObjectImportFileStore(new MemoryObjectStore());
    const key = files.keyOf(market, idOf(3));
    await files.put(key, Buffer.from('csv'));
    await expect(files.delete(key)).resolves.toBeUndefined();
    expect(await files.get(key)).toBeNull();
  });
});
