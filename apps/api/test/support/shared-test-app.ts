import { createTestApp, type TestApp, type TestAppOptions } from './test-app';
import { MemoryRateLimitCounters } from './memory-rate-limit-counters';

// Booting the real AppModule takes over a second and grows with every module, so a spec file
// that boots it again for each test spends nearly all its time there. These two helpers let such
// a file boot each application it needs once, while every test still starts from fresh fakes.

/**
 * The applications of one spec file, each booted once and closed together after the file.
 * An application is shared only between tests that name the same `variant`, so tests that need
 * other environment values or other providers name another one.
 *
 * What a fresh application gave a test and this keeps: empty rate-limit counters and empty log
 * lines. The fakes behind the application are the file's own: it resets them before each test, or
 * creates them again and registers them through {@link current}.
 *
 * State the application keeps in its own memory stays from test to test: the short-lived caches of
 * the storefront briefs, the store directory, area names and Market languages, and the carriers'
 * circuit breakers. A file whose tests reach one of those with changing answers boots its own
 * application per test (`createTestApp`), or replaces the provider that holds the state.
 *
 * The applications of a file live side by side until the file ends, so code that keeps state for the
 * whole process (a module-level variable, a global) is shared between its variants.
 */
export class SharedTestApps {
  readonly #booted = new Map<
    string,
    TestApp & { readonly counters: MemoryRateLimitCounters; readonly setup: string }
  >();

  async get(
    variant: string,
    options: Omit<TestAppOptions, 'rateLimitStore' | 'rateLimitCounters'>,
  ): Promise<TestApp> {
    const { env, panelOrigins, serviceAreas } = options;
    const setup = JSON.stringify({ env, panelOrigins, serviceAreas });
    let shared = this.#booted.get(variant);
    if (shared !== undefined && shared.setup !== setup) {
      throw new Error(`the shared application "${variant}" was booted with other options`);
    }
    if (shared === undefined) {
      const counters = new MemoryRateLimitCounters();
      const booted = await createTestApp({ ...options, rateLimitCounters: counters });
      shared = { ...booted, counters, setup };
      this.#booted.set(variant, shared);
    }
    shared.counters.reset();
    // All of them: nestjs-pino writes the lines of every application of a file to the first one.
    for (const one of this.#booted.values()) one.logLines.length = 0;
    return shared;
  }

  async close(): Promise<void> {
    const booted = [...this.#booted.values()];
    this.#booted.clear();
    for (const { app } of booted) await app.close();
  }
}

/**
 * A provider value that passes every call on to the fake `read` returns at that moment, so a
 * shared application uses the fake the running test created, never the one of an earlier test.
 * It passes on properties and methods only: `instanceof`, spreading and the properties of a method
 * (such as a mock's `.mock`) do not work through it, so a test looks at its own fake instead.
 */
export function current<T extends object>(read: () => T): T {
  return new Proxy({} as T, {
    get: (_target, key) => {
      const fake = read();
      const value: unknown = Reflect.get(fake, key, fake);
      return typeof value === 'function' ? (value.bind(fake) as unknown) : value;
    },
    set: (_target, key, value) => Reflect.set(read(), key, value),
    has: (_target, key) => Reflect.has(read(), key),
  });
}
