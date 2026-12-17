import {
  isBlogMediaUploadRequest,
  isCategoryImageUploadRequest,
  isCategoryImportUploadRequest,
  isLegalSignOffUploadRequest,
  isTranslationImportUploadRequest,
  isSiteLogoUploadRequest,
  isSeoImageUploadRequest,
  isSlideImageUploadRequest,
  isPhotoMarkCheckRequest,
  isPlatformImportPhotoRequest,
  isPlatformProductImageUploadRequest,
  isReviewPhotoUploadRequest,
  isStoreImageUploadRequest,
  isStoreProfileSaveRequest,
} from './configure-app';

// Which requests may carry the large (5.8 MB) body of a store logo or banner (Hassan H4).

const COOKIE = '__Host-session-seller-AU=abc123_-XYZ';
const OK = { cookie: COOKIE, 'x-csrf-token': 'token' };

describe('isStoreImageUploadRequest', () => {
  it.each(['logo', 'banner'])(
    'takes the large body of a PUT %s with a seller session and CSRF header',
    (kind) => {
      expect(isStoreImageUploadRequest('PUT', `/sellers/store-profile/${kind}`, OK)).toBe(true);
      expect(isStoreImageUploadRequest('PUT', `/sellers/store-profile/${kind}/?x=1`, OK)).toBe(
        true,
      );
      expect(
        isStoreImageUploadRequest('PUT', `/sellers/store-profile/${kind}`, {
          cookie: `theme=dark; ${COOKIE}`,
          'x-csrf-token': 'token',
        }),
      ).toBe(true);
    },
  );

  it.each([
    ['no headers at all', undefined],
    ['no cookie', { 'x-csrf-token': 'token' }],
    ['no CSRF header', { cookie: COOKIE }],
    ['an empty CSRF header', { cookie: COOKIE, 'x-csrf-token': '' }],
    ['a customer cookie', { cookie: '__Host-session-customer-AU=abc', 'x-csrf-token': 't' }],
    ['an admin cookie', { cookie: '__Host-session-admin-AU=abc', 'x-csrf-token': 't' }],
    [
      'a cookie that only ends like a seller one',
      { cookie: 'x__Host-session-seller-AU=a', 'x-csrf-token': 't' },
    ],
    ['an empty seller cookie value', { cookie: '__Host-session-seller-AU=', 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(isStoreImageUploadRequest('PUT', '/sellers/store-profile/logo', headers)).toBe(false);
  });

  it.each([
    ['POST', '/sellers/store-profile/logo'],
    ['GET', '/sellers/store-profile/logo'],
    ['PUT', '/sellers/store-profile/about'],
    ['PUT', '/sellers/store-profile/avatar'],
    ['PUT', '/sellers/store-profile/logo/extra'],
    [undefined, '/sellers/store-profile/logo'],
    ['PUT', undefined],
  ])('is false for %s %s even with a session', (method, url) => {
    expect(isStoreImageUploadRequest(method, url, OK)).toBe(false);
  });
});

describe('isStoreProfileSaveRequest', () => {
  it('takes the large body of the whole-profile PUT with a seller session and CSRF header', () => {
    expect(isStoreProfileSaveRequest('PUT', '/sellers/store-profile', OK)).toBe(true);
    expect(isStoreProfileSaveRequest('PUT', '/sellers/store-profile/?x=1', OK)).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no cookie', { 'x-csrf-token': 'token' }],
    ['no CSRF header', { cookie: COOKIE }],
    ['a customer cookie', { cookie: '__Host-session-customer-AU=abc', 'x-csrf-token': 't' }],
    ['an admin cookie', { cookie: '__Host-session-admin-AU=abc', 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(isStoreProfileSaveRequest('PUT', '/sellers/store-profile', headers)).toBe(false);
  });

  it.each([
    ['GET', '/sellers/store-profile'],
    ['POST', '/sellers/store-profile'],
    ['PUT', '/sellers/store-profile/about'],
    ['PUT', '/sellers/store-profile/logo'],
    ['PUT', '/sellers/store-profile/extra'],
    [undefined, '/sellers/store-profile'],
    ['PUT', undefined],
  ])('is false for %s %s even with a session', (method, url) => {
    expect(isStoreProfileSaveRequest(method, url, OK)).toBe(false);
  });
});

describe('isSlideImageUploadRequest', () => {
  const ADMIN_OK = { cookie: '__Host-session-admin-AU=abc123_-XYZ', 'x-csrf-token': 'token' };

  it('takes the large body of a POST of a slide image with an admin session and CSRF header', () => {
    expect(isSlideImageUploadRequest('POST', '/storefront/admin/slide-images', ADMIN_OK)).toBe(
      true,
    );
    expect(isSlideImageUploadRequest('POST', '/storefront/admin/slide-images/?x=1', ADMIN_OK)).toBe(
      true,
    );
  });

  it.each([
    ['a GET', 'GET', '/storefront/admin/slide-images', ADMIN_OK],
    ['another path', 'POST', '/storefront/admin/slides', ADMIN_OK],
    ['no headers', 'POST', '/storefront/admin/slide-images', undefined],
    ['no CSRF header', 'POST', '/storefront/admin/slide-images', { cookie: ADMIN_OK.cookie }],
    [
      'a seller cookie',
      'POST',
      '/storefront/admin/slide-images',
      { cookie: '__Host-session-seller-AU=abc', 'x-csrf-token': 't' },
    ],
  ])('keeps the small body for %s', (_name, method, url, headers) => {
    expect(isSlideImageUploadRequest(method, url, headers)).toBe(false);
  });
});

describe('isSiteLogoUploadRequest', () => {
  const ADMIN_OK = { cookie: '__Host-session-admin-AU=abc123_-XYZ', 'x-csrf-token': 'token' };
  const PATH = '/storefront/admin/appearance/logo/images';

  it('takes the large body of a POST of a logo picture with an admin session and CSRF header', () => {
    expect(isSiteLogoUploadRequest('POST', PATH, ADMIN_OK)).toBe(true);
    expect(isSiteLogoUploadRequest('POST', `${PATH}/?x=1`, ADMIN_OK)).toBe(true);
  });

  it.each([
    ['a GET', 'GET', PATH, ADMIN_OK],
    ['the save route', 'PUT', '/storefront/admin/appearance/logo', ADMIN_OK],
    ['no headers', 'POST', PATH, undefined],
    ['no CSRF header', 'POST', PATH, { cookie: ADMIN_OK.cookie }],
    [
      'a seller cookie',
      'POST',
      PATH,
      { cookie: '__Host-session-seller-AU=abc', 'x-csrf-token': 't' },
    ],
  ])('keeps the small body for %s', (_name, method, url, headers) => {
    expect(isSiteLogoUploadRequest(method, url, headers)).toBe(false);
  });
});

describe('isBlogMediaUploadRequest', () => {
  const ADMIN_OK = { cookie: '__Host-session-admin-ZZ=abc123_-XYZ', 'x-csrf-token': 'token' };

  it('takes the large body of a POST of a blog picture with an admin session and CSRF header', () => {
    expect(isBlogMediaUploadRequest('POST', '/blog/admin/media', ADMIN_OK)).toBe(true);
    expect(isBlogMediaUploadRequest('POST', '/blog/admin/media/?x=1', ADMIN_OK)).toBe(true);
  });

  it.each([
    ['a GET', 'GET', '/blog/admin/media', ADMIN_OK],
    [
      'a rendition path',
      'POST',
      '/blog/admin/media/0193b2c4-1111-7222-8333-444455556666/large',
      ADMIN_OK,
    ],
    ['the posts', 'POST', '/blog/admin/posts', ADMIN_OK],
    ['no headers', 'POST', '/blog/admin/media', undefined],
    ['no CSRF header', 'POST', '/blog/admin/media', { cookie: ADMIN_OK.cookie }],
    [
      'a seller cookie',
      'POST',
      '/blog/admin/media',
      { cookie: '__Host-session-seller-AU=abc', 'x-csrf-token': 't' },
    ],
  ])('keeps the small body for %s', (_name, method, url, headers) => {
    expect(isBlogMediaUploadRequest(method, url, headers)).toBe(false);
  });
});

describe('isPhotoMarkCheckRequest (photo studio 3g)', () => {
  const PATH = '/catalog/admin/photo-studio/check-photo';
  const ADMIN_OK = { cookie: '__Host-session-admin-ZZ=abc123_-XYZ', 'x-csrf-token': 'token' };

  it('takes the large body of a POST of Check a photo with an admin session and CSRF header', () => {
    expect(isPhotoMarkCheckRequest('POST', PATH, ADMIN_OK)).toBe(true);
    expect(isPhotoMarkCheckRequest('POST', `${PATH}/?x=1`, ADMIN_OK)).toBe(true);
  });

  it.each([
    ['a GET', 'GET', PATH, ADMIN_OK],
    ['the settings', 'POST', '/catalog/admin/photo-studio/settings', ADMIN_OK],
    ['a longer path', 'POST', `${PATH}/more`, ADMIN_OK],
    ['no headers', 'POST', PATH, undefined],
    ['no CSRF header', 'POST', PATH, { cookie: ADMIN_OK.cookie }],
    [
      'a seller cookie',
      'POST',
      PATH,
      { cookie: '__Host-session-seller-AU=abc', 'x-csrf-token': 't' },
    ],
  ])('keeps the small body for %s', (_name, method, url, headers) => {
    expect(isPhotoMarkCheckRequest(method, url, headers)).toBe(false);
  });
});

describe('isCategoryImageUploadRequest', () => {
  const ID = '0193b2c4-1111-7222-8333-444455556666';
  const ADMIN = '__Host-session-admin-AU=abc123_-XYZ';
  const ADMIN_OK = { cookie: ADMIN, 'x-csrf-token': 'token' };

  it('takes the large body of a PUT of a category image with an admin session and CSRF header', () => {
    expect(
      isCategoryImageUploadRequest('PUT', `/catalog/admin/categories/${ID}/image`, ADMIN_OK),
    ).toBe(true);
    expect(
      isCategoryImageUploadRequest('PUT', `/catalog/admin/categories/${ID}/image/?x=1`, {
        cookie: `theme=dark; ${ADMIN}`,
        'x-csrf-token': 'token',
      }),
    ).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no cookie', { 'x-csrf-token': 'token' }],
    ['no CSRF header', { cookie: ADMIN }],
    ['an empty CSRF header', { cookie: ADMIN, 'x-csrf-token': '' }],
    ['a seller cookie', { cookie: COOKIE, 'x-csrf-token': 't' }],
    ['a customer cookie', { cookie: '__Host-session-customer-AU=abc', 'x-csrf-token': 't' }],
    [
      'a cookie that only ends like an admin one',
      { cookie: 'x__Host-session-admin-AU=a', 'x-csrf-token': 't' },
    ],
    ['an empty admin cookie value', { cookie: '__Host-session-admin-AU=', 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(
      isCategoryImageUploadRequest('PUT', `/catalog/admin/categories/${ID}/image`, headers),
    ).toBe(false);
  });

  it.each([
    ['POST', `/catalog/admin/categories/${ID}/image`],
    ['GET', `/catalog/admin/categories/${ID}/image`],
    ['PUT', `/catalog/admin/categories/${ID}`],
    ['PUT', `/catalog/admin/categories/${ID}/image/remove`],
    ['PUT', '/catalog/admin/categories/not-a-uuid/image'],
    ['PUT', `/catalog/seller/categories/${ID}/image`],
    [undefined, `/catalog/admin/categories/${ID}/image`],
    ['PUT', undefined],
  ])('is false for %s %s even with a session', (method, url) => {
    expect(isCategoryImageUploadRequest(method, url, ADMIN_OK)).toBe(false);
  });
});

describe('isPlatformProductImageUploadRequest', () => {
  const ID = '0193b2c4-1111-7222-8333-444455556666';
  const ADMIN = '__Host-session-admin-AU=abc123_-XYZ';
  const ADMIN_OK = { cookie: ADMIN, 'x-csrf-token': 'token' };
  const PATH = `/catalog/admin/platform-products/${ID}/images`;

  it('takes the photo body of a POST with an admin session and CSRF header', () => {
    expect(isPlatformProductImageUploadRequest('POST', PATH, ADMIN_OK)).toBe(true);
    expect(
      isPlatformProductImageUploadRequest('POST', `${PATH}/?x=1`, {
        cookie: `theme=dark; ${ADMIN}`,
        'x-csrf-token': 'token',
      }),
    ).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no cookie', { 'x-csrf-token': 'token' }],
    ['no CSRF header', { cookie: ADMIN }],
    ['an empty CSRF header', { cookie: ADMIN, 'x-csrf-token': '' }],
    ['a seller cookie', { cookie: COOKIE, 'x-csrf-token': 't' }],
    ['an empty admin cookie value', { cookie: '__Host-session-admin-AU=', 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(isPlatformProductImageUploadRequest('POST', PATH, headers)).toBe(false);
  });

  it.each([
    ['PUT', PATH],
    ['GET', PATH],
    ['DELETE', `${PATH}/${ID}`],
    ['POST', `${PATH}/${ID}`],
    ['POST', '/catalog/admin/platform-products/not-a-uuid/images'],
    ['POST', `/catalog/admin/products/${ID}/images`],
    [undefined, PATH],
    ['POST', undefined],
  ])('is false for %s %s even with a session', (method, url) => {
    expect(isPlatformProductImageUploadRequest(method, url, ADMIN_OK)).toBe(false);
  });
});

describe('isCategoryImportUploadRequest', () => {
  const ADMIN = '__Host-session-admin-AU=abc123_-XYZ';
  const ADMIN_OK = { cookie: ADMIN, 'x-csrf-token': 'token' };

  it.each(['dry-run', 'apply'])(
    'takes the large body of a POST to import/%s with an admin session and CSRF header',
    (step) => {
      expect(
        isCategoryImportUploadRequest(
          'POST',
          `/catalog/admin/category-tree/import/${step}`,
          ADMIN_OK,
        ),
      ).toBe(true);
      expect(
        isCategoryImportUploadRequest(
          'POST',
          `/catalog/admin/category-tree/import/${step}/?x=1`,
          ADMIN_OK,
        ),
      ).toBe(true);
    },
  );

  it.each([
    ['no headers at all', undefined],
    ['no CSRF header', { cookie: ADMIN }],
    ['a seller cookie', { cookie: COOKIE, 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(
      isCategoryImportUploadRequest('POST', '/catalog/admin/category-tree/import/dry-run', headers),
    ).toBe(false);
  });

  it.each([
    ['GET', '/catalog/admin/category-tree/import/dry-run'],
    ['PUT', '/catalog/admin/category-tree/import/apply'],
    ['POST', '/catalog/admin/category-tree/export'],
    ['POST', '/catalog/admin/category-tree/import'],
    ['POST', '/catalog/admin/category-tree/import/other'],
    ['POST', '/catalog/admin/category-tree/import/dry-run/x'],
    [undefined, '/catalog/admin/category-tree/import/apply'],
    ['POST', undefined],
  ])('keeps the 64 KiB parser for %s %s', (method, url) => {
    expect(isCategoryImportUploadRequest(method, url, ADMIN_OK)).toBe(false);
  });
});

describe('isTranslationImportUploadRequest', () => {
  const ADMIN = '__Host-session-admin-AU=abc123_-XYZ';
  const ADMIN_OK = { cookie: ADMIN, 'x-csrf-token': 'token' };
  const PATH = '/languages/admin/translations/import';

  it('takes the large body of a POST to the import with an admin session and CSRF header', () => {
    expect(isTranslationImportUploadRequest('POST', PATH, ADMIN_OK)).toBe(true);
    expect(isTranslationImportUploadRequest('POST', `${PATH}/?x=1`, ADMIN_OK)).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no CSRF header', { cookie: ADMIN }],
    ['a seller cookie', { cookie: COOKIE, 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(isTranslationImportUploadRequest('POST', PATH, headers)).toBe(false);
  });

  it.each([
    ['GET', PATH],
    ['PUT', PATH],
    ['POST', '/languages/admin/translations/save'],
    ['POST', '/languages/admin/translations/export'],
    ['POST', `${PATH}/x`],
    [undefined, PATH],
    ['POST', undefined],
  ])('keeps the 64 KiB parser for %s %s', (method, url) => {
    expect(isTranslationImportUploadRequest(method, url, ADMIN_OK)).toBe(false);
  });
});

describe('isLegalSignOffUploadRequest', () => {
  const ADMIN = '__Host-session-admin-AU=abc123_-XYZ';
  const ADMIN_OK = { cookie: ADMIN, 'x-csrf-token': 'token' };
  const PATH = '/languages/admin/languages/fa/legal-sign-offs';

  it('takes the large body of a POST of a sign-off with an admin session and CSRF header', () => {
    expect(isLegalSignOffUploadRequest('POST', PATH, ADMIN_OK)).toBe(true);
    expect(isLegalSignOffUploadRequest('POST', `${PATH}/?x=1`, ADMIN_OK)).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no CSRF header', { cookie: ADMIN }],
    ['a seller cookie', { cookie: COOKIE, 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(isLegalSignOffUploadRequest('POST', PATH, headers)).toBe(false);
  });

  it.each([
    ['GET', PATH],
    ['POST', '/languages/admin/languages/fa/native-review'],
    ['POST', '/languages/admin/languages/FA/legal-sign-offs'],
    ['POST', '/languages/admin/languages/fa/legal-sign-offs/x'],
    ['POST', '/languages/admin/languages/../legal-sign-offs'],
    [undefined, PATH],
    ['POST', undefined],
  ])('keeps the 64 KiB parser for %s %s', (method, url) => {
    expect(isLegalSignOffUploadRequest(method, url, ADMIN_OK)).toBe(false);
  });
});

describe('isReviewPhotoUploadRequest', () => {
  const REVIEW = '0193f1c2-0000-7000-8000-000000000001';
  const BUYER = { cookie: '__Host-session-customer-AU=abc123', 'x-csrf-token': 'token' };

  it('takes the large body of a buyer photo upload with a customer session and CSRF header', () => {
    expect(isReviewPhotoUploadRequest('POST', `/reviews/products/${REVIEW}/photos`, BUYER)).toBe(
      true,
    );
    expect(
      isReviewPhotoUploadRequest('POST', `/reviews/products/${REVIEW}/photos/?x=1`, {
        cookie: `theme=dark; __Host-session-customer-ZZ=x`,
        'x-csrf-token': 't',
      }),
    ).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no cookie', { 'x-csrf-token': 'token' }],
    ['no CSRF header', { cookie: BUYER.cookie }],
    ['an empty CSRF header', { cookie: BUYER.cookie, 'x-csrf-token': '' }],
    ['a seller cookie', { cookie: '__Host-session-seller-AU=abc', 'x-csrf-token': 't' }],
    ['an admin cookie', { cookie: '__Host-session-admin-AU=abc', 'x-csrf-token': 't' }],
    ['an empty customer cookie', { cookie: '__Host-session-customer-AU=', 'x-csrf-token': 't' }],
  ])('keeps the small parser for %s', (_, headers) => {
    expect(isReviewPhotoUploadRequest('POST', `/reviews/products/${REVIEW}/photos`, headers)).toBe(
      false,
    );
  });

  it.each([
    ['GET', `/reviews/products/${REVIEW}/photos`],
    ['PUT', `/reviews/products/${REVIEW}/photos`],
    ['POST', `/reviews/products/${REVIEW}`],
    ['POST', `/reviews/products/${REVIEW}/photos/extra`],
    ['POST', '/reviews/products/not-a-review-id-at-all-but-36-chars!/photos'],
    ['POST', `/reviews/products/${REVIEW}/report`],
    [undefined, `/reviews/products/${REVIEW}/photos`],
    ['POST', undefined],
  ])('is false for %s %s even with a session', (method, url) => {
    expect(isReviewPhotoUploadRequest(method, url, BUYER)).toBe(false);
  });
});

describe('isPlatformImportPhotoRequest (photo studio 3h)', () => {
  const ID = '0193b2c4-1111-7222-8333-444455556666';
  const ADMIN = '__Host-session-admin-AU=abc123_-XYZ';
  const ADMIN_OK = { cookie: ADMIN, 'x-csrf-token': 'token' };
  const PATH = `/catalog/admin/platform-imports/${ID}/photos`;

  it('takes the photo body of a POST with an admin session and CSRF header', () => {
    expect(isPlatformImportPhotoRequest('POST', PATH, ADMIN_OK)).toBe(true);
    expect(isPlatformImportPhotoRequest('POST', `${PATH}/?x=1`, ADMIN_OK)).toBe(true);
  });

  it.each([
    ['no headers at all', undefined],
    ['no cookie', { 'x-csrf-token': 'token' }],
    ['no CSRF header', { cookie: ADMIN }],
    ['an empty CSRF header', { cookie: ADMIN, 'x-csrf-token': '' }],
    ['a seller cookie', { cookie: COOKIE, 'x-csrf-token': 't' }],
  ])('keeps the 64 KiB parser for %s', (_, headers) => {
    expect(isPlatformImportPhotoRequest('POST', PATH, headers)).toBe(false);
  });

  it.each([
    ['GET', PATH],
    ['PUT', PATH],
    ['POST', `/catalog/admin/platform-imports/${ID}/start`],
    ['POST', '/catalog/admin/platform-imports/not-a-uuid/photos'],
    ['POST', `/catalog/admin/platform-products/${ID}/photos`],
    [undefined, PATH],
    ['POST', undefined],
  ])('is false for %s %s even with a session', (method, url) => {
    expect(isPlatformImportPhotoRequest(method, url, ADMIN_OK)).toBe(false);
  });
});

describe('isSeoImageUploadRequest', () => {
  const ADMIN_OK = { cookie: '__Host-session-admin-AU=abc123_-XYZ', 'x-csrf-token': 'token' };

  it.each(['/storefront/admin/seo-images/share', '/storefront/admin/seo-images/site-icon/?x=1'])(
    'takes the large body of a POST of %s with an admin session and CSRF header',
    (url) => {
      expect(isSeoImageUploadRequest('POST', url, ADMIN_OK)).toBe(true);
    },
  );

  it.each([
    ['a GET', 'GET', '/storefront/admin/seo-images/share', ADMIN_OK],
    ['another path', 'POST', '/storefront/admin/seo-images/other', ADMIN_OK],
    ['no headers', 'POST', '/storefront/admin/seo-images/share', undefined],
    ['no CSRF header', 'POST', '/storefront/admin/seo-images/share', { cookie: ADMIN_OK.cookie }],
    [
      'a seller cookie',
      'POST',
      '/storefront/admin/seo-images/site-icon',
      { cookie: '__Host-session-seller-AU=abc', 'x-csrf-token': 't' },
    ],
  ])('keeps the small body for %s', (_name, method, url, headers) => {
    expect(isSeoImageUploadRequest(method, url, headers)).toBe(false);
  });
});
