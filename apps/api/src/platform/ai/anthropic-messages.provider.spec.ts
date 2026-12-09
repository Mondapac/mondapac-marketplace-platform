import { AnthropicMessagesProvider, type Fetch } from './anthropic-messages.provider';
import { InHouseHttpProvider } from './in-house-http.provider';
import type { ModelCredentials, ModelRequest } from './model-provider';

const CREDENTIALS: ModelCredentials = {
  apiKey: 'sk-test-canary-key-0001',
  model: 'claude-haiku-5-5',
  route: 'anthropic-api',
  region: null,
  endpoint: null,
};

const REQUEST: ModelRequest = {
  system: 'Read the table.',
  messages: [
    {
      role: 'user',
      blocks: [
        { type: 'media', mediaType: 'image/png', data: 'aGVsbG8=', pages: 1 },
        { type: 'media', mediaType: 'application/pdf', data: 'cGRm', pages: 2 },
        { type: 'text', text: 'Rows please.' },
      ],
    },
  ],
  tools: [],
  maxOutputTokens: 100,
};

describe('AnthropicMessagesProvider files (seller assistant phase 4)', () => {
  it('sends a picture as an image block and a PDF as a document block', async () => {
    let body: { messages: { content: unknown[] }[] } | null = null;
    const fetchFn: Fetch = (_url, init) => {
      body = JSON.parse(init.body as string) as typeof body;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            content: [{ type: 'text', text: 'ok' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 5, output_tokens: 1 },
          }),
          { status: 200 },
        ),
      );
    };
    await new AnthropicMessagesProvider(fetchFn).call(
      CREDENTIALS,
      REQUEST,
      new AbortController().signal,
    );
    expect(body!.messages[0]!.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: 'cGRm' },
      },
      { type: 'text', text: 'Rows please.' },
    ]);
  });

  it('never sends a file to the in-house endpoint', async () => {
    const fetchFn: Fetch = () => Promise.reject(new Error('must not be called'));
    await expect(
      new InHouseHttpProvider(fetchFn).call(
        {
          ...CREDENTIALS,
          route: 'in-house-http',
          endpoint: 'https://house.example.com/mondapac',
        },
        REQUEST,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ kind: 'client' });
  });
});
