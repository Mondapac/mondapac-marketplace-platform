import { beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyPhotoFailure, photoKeyOf, pickPhotos, runPhotoQueue } from './photo-queue.ts';

const callApi = vi.hoisted(() => vi.fn());
const prepareImage = vi.hoisted(() => vi.fn());
vi.mock('../../api/client.ts', () => ({ callApi }));
vi.mock('../../categories/image-prepare.ts', () => ({ prepareImage }));

const file = (name: string): File => new File(['x'], name, { type: 'image/jpeg' });
const failure = (code: string) => ({ ok: false, failure: { code, status: 409 } });

describe('photoKeyOf', () => {
  it('keeps the last part of a path, cleaned and lower case', () => {
    expect(photoKeyOf('Photos/Lamb  Shoulder.JPG')).toBe('lamb shoulder.jpg');
    expect(photoKeyOf('a\\b\\C.png')).toBe('c.png');
    expect(photoKeyOf('///')).toBe('import');
  });
});

describe('pickPhotos', () => {
  it('counts what it leaves out', () => {
    const picked = pickPhotos(
      [file('a.jpg'), file('A.JPG'), file('b.png'), file('notes.txt'), file('c.webp')],
      new Set(['a.jpg', 'c.webp']),
    );
    expect(picked.items.map((item) => item.key)).toEqual(['a.jpg', 'c.webp']);
    expect(picked).toMatchObject({ notPhotos: 1, notAsked: 1, sameName: 1, overLimit: 0 });
  });
});

describe('classifyPhotoFailure', () => {
  it('sorts codes into results and stops', () => {
    expect(classifyPhotoFailure('a', { code: 'import.photo-not-named' } as never)).toEqual({
      result: { name: 'a', outcome: 'not-named', code: 'import.photo-not-named' },
    });
    expect(classifyPhotoFailure('a', { code: 'file.too-small' } as never)).toMatchObject({
      result: { outcome: 'refused' },
    });
    expect(classifyPhotoFailure('a', { code: 'import.photos-limit' } as never)).toEqual({
      stop: { kind: 'full' },
    });
    expect(classifyPhotoFailure('a', { code: 'import.photos-closed' } as never)).toEqual({
      stop: { kind: 'closed' },
    });
    expect(classifyPhotoFailure('a', { code: 'access.denied' } as never)).toEqual({
      stop: { kind: 'access' },
    });
    expect(classifyPhotoFailure('a', { code: 'network' } as never)).toEqual({
      stop: { kind: 'unavailable' },
    });
  });
});

describe('runPhotoQueue', () => {
  beforeEach(() => {
    callApi.mockReset();
    prepareImage.mockReset();
    prepareImage.mockResolvedValue({ kind: 'ready', data: 'AAAA' });
  });
  const items = ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => ({
    name,
    key: name,
    file: file(name),
  }));
  const run = (cancelled = () => false) => {
    const results: string[] = [];
    const end = runPhotoQueue(items, {
      importId: 'job',
      csrfToken: 't',
      onResult: (r) => results.push(`${r.name}:${r.outcome}`),
      cancelled,
    });
    return { end, results };
  };

  it('sends each picture and carries on after a refusal', async () => {
    callApi
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(failure('file.unreadable'))
      .mockResolvedValueOnce({ ok: true });
    const { end, results } = run();
    expect(await end).toEqual({ remaining: [], stop: null });
    expect(results).toEqual(['a.jpg:added', 'b.jpg:refused', 'c.jpg:added']);
    expect(callApi.mock.calls[0]?.[1]).toBe('catalog/admin/platform-imports/job/photos');
  });

  it('stops when the step closes and hands back the rest', async () => {
    callApi
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce(failure('import.photos-closed'));
    const { end } = run();
    const done = await end;
    expect(done.stop).toEqual({ kind: 'closed' });
    expect(done.remaining.map((i) => i.name)).toEqual(['b.jpg', 'c.jpg']);
  });

  it('stops between pictures when cancelled', async () => {
    const { end } = run(() => true);
    expect((await end).remaining).toHaveLength(3);
    expect(callApi).not.toHaveBeenCalled();
  });
});
