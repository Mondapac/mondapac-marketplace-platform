import { isListPhotoRequest, LIST_PHOTO_BODY_LIMIT } from '../src/configure-app';
import { LIST_PHOTO_MAX_BYTES } from '../src/modules/assistant/domain/list-photo';

// Which requests get the photo body parser of the buyer assistant's list photo (stage 3): that one
// route, only as POST, only when a BFF proved the client address (the storefront's relay, which
// caps the body itself). Guests may send it, so no session cookie is asked for.

const PATH = '/assistant/list-photos';

describe('assistant list photo body route', () => {
  it('gives the photo body to the list photo route relayed by a BFF', () => {
    expect(isListPhotoRequest('POST', PATH, true)).toBe(true);
    expect(isListPhotoRequest('POST', `${PATH}/`, true)).toBe(true);
    expect(isListPhotoRequest('POST', `${PATH}?x=1`, true)).toBe(true);
  });

  it('keeps it from a request that no BFF relayed', () => {
    expect(isListPhotoRequest('POST', PATH, false)).toBe(false);
  });

  it.each([
    ['GET', PATH],
    [undefined, PATH],
    ['POST', undefined],
    ['POST', `${PATH}/extra`],
    ['POST', '/assistant/conversations'],
  ])('does not give it to %s %s', (method, url) => {
    expect(isListPhotoRequest(method, url, true)).toBe(false);
  });

  it('takes the largest photo the flow accepts within the body limit', () => {
    const largest =
      Math.ceil(LIST_PHOTO_MAX_BYTES / 3) * 4 + '{"data":"","visitor":""}'.length + 64;
    const limit = /^(\d+)kb$/.exec(LIST_PHOTO_BODY_LIMIT);
    expect(limit).not.toBeNull();
    expect(largest).toBeLessThanOrEqual(Number(limit?.[1]) * 1024);
  });
});
