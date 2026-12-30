import 'reflect-metadata';
import { SELLERS_FACADE } from './contracts/sellers.facade';
import { SellersModule } from './sellers.module';

// The facade takes its use cases by position. One name missing in `inject` moves every later use case
// to the wrong method, and neither the types nor a test with fakes can see it.
interface Factory {
  readonly provide: unknown;
  readonly inject: readonly { readonly name: string }[];
  readonly useFactory: (...parts: unknown[]) => { readonly useCases: Record<string, unknown> };
}

it('gives every use case of the sellers facade to the method that names it', () => {
  const providers = Reflect.getMetadata('providers', SellersModule) as readonly Factory[];
  const { inject, useFactory } = providers.find(({ provide }) => provide === SELLERS_FACADE)!;
  expect(inject).toHaveLength(useFactory.length);
  const { useCases } = useFactory(...inject);
  const wrong = Object.entries(useCases).filter(([method, useCase]) => {
    const name = (useCase as { readonly name: string } | undefined)?.name.toLowerCase() ?? '';
    return !name.includes(method.toLowerCase());
  });
  expect(wrong.map(([method]) => method)).toEqual([]);
});
