// A browser's push parts for tests: jsdom has none of them.

interface Subscription {
  options: { applicationServerKey: ArrayBuffer };
  toJSON: () => object;
  unsubscribe: () => Promise<boolean>;
}

export function browserPush() {
  const state = {
    permission: 'granted' as NotificationPermission,
    fails: false,
    /** The worker's script never arrives. */
    hangs: false,
    order: [] as string[],
    subscription: null as Subscription | null,
    subscribed(publicKey: string): Subscription {
      const bytes = Uint8Array.from(atob(publicKey), (char) => char.charCodeAt(0));
      const subscription: Subscription = {
        options: { applicationServerKey: bytes.buffer },
        toJSON: () => ({
          endpoint: 'https://push.test/1',
          expirationTime: null,
          keys: { p256dh: 'p', auth: 'a' },
        }),
        unsubscribe: () => {
          state.subscription = null;
          return Promise.resolve(true);
        },
      };
      state.subscription = subscription;
      return subscription;
    },
  };
  const registration = {
    update: () => {
      state.order.push('update');
      if (state.hangs) return new Promise<void>(() => {});
      return state.fails ? Promise.reject(new Error('503')) : Promise.resolve();
    },
    pushManager: {
      getSubscription: () => Promise.resolve(state.subscription),
      subscribe: ({ applicationServerKey }: { applicationServerKey: string }) => {
        state.order.push(`subscribe ${applicationServerKey}`);
        return state.fails
          ? Promise.reject(new Error('push service error'))
          : Promise.resolve(state.subscribed(applicationServerKey));
      },
    },
  };
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve(registration),
      getRegistration: () => Promise.resolve(registration),
      register: (path: string, { updateViaCache }: { updateViaCache: string }) => {
        state.order.push(`register ${path} ${updateViaCache}`);
        return Promise.resolve(registration);
      },
    },
  });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      get permission() {
        return state.permission;
      },
      requestPermission: () => {
        state.order.push('permission');
        return Promise.resolve(state.permission);
      },
    },
  });
  // jsdom has no matchMedia; the panel asks it for "opened from its icon".
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  return state;
}
