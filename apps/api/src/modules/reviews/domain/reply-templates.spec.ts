import { validateReplyTemplateInput } from './reply-templates';

describe('validateReplyTemplateInput', () => {
  const limits = { bodyMaxLength: 50 };

  it('trims a name and a text', () => {
    expect(validateReplyTemplateInput({ name: '  Thanks ', body: ' Thank you! ' }, limits)).toEqual(
      {
        ok: true,
        value: { name: 'Thanks', body: 'Thank you!' },
      },
    );
  });

  it('refuses a missing, empty, too long or wrongly typed field and names its path only', () => {
    const result = validateReplyTemplateInput({ name: '', body: 'x'.repeat(51) }, limits);
    expect(result).toEqual({
      ok: false,
      error: [
        { path: 'name', code: 'required' },
        { path: 'body', code: 'length' },
      ],
    });
    expect(validateReplyTemplateInput({ name: 5 }, limits)).toEqual({
      ok: false,
      error: [
        { path: 'name', code: 'type' },
        { path: 'body', code: 'type' },
      ],
    });
    const longName = validateReplyTemplateInput({ name: 'n'.repeat(61), body: 'ok' }, limits);
    expect(longName).toEqual({ ok: false, error: [{ path: 'name', code: 'length' }] });
  });
});
