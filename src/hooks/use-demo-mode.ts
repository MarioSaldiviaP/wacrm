'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { DemoViewId } from '@/lib/demo/worlds';

// Which view this device shows: the real account, or a sample company.
// Device-scoped, like the theme. In a sample view nothing is read from
// the account, written or sent.
export type AppView = 'real' | DemoViewId;

const KEY = 'wsp-demo-mode';
const EVENT = 'wsp-demo-mode';
const CLIENT_KEY = 'wsp-demo-client';

// Opening `/dashboard#cliente=Name` shows the client demo under that name
// on this device. After the `#` it never reaches a server or its logs.
const adoptClient = () => {
  const name = new URLSearchParams(location.hash.slice(1)).get('cliente')?.trim().slice(0, 40);
  if (!name) return;
  try {
    localStorage.setItem(CLIENT_KEY, name);
    localStorage.setItem(KEY, 'cliente');
  } catch {
    // Private browsing: the demo opens without the name.
  }
  history.replaceState(history.state, '', location.pathname + location.search);
  window.dispatchEvent(new Event(EVENT));
};
if (typeof window !== 'undefined') {
  adoptClient();
  window.addEventListener('hashchange', adoptClient);
}

const readClient = () => {
  try {
    return localStorage.getItem(CLIENT_KEY);
  } catch {
    return null;
  }
};

const read = (): AppView => {
  try {
    const v = localStorage.getItem(KEY);
    // '1' is how the first demo mode was stored.
    return v === 'cliente' ? v : v === 'completa' || v === '1' ? 'completa' : 'real';
  } catch {
    return 'real';
  }
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
};

export function useDemoView() {
  const view = useSyncExternalStore<AppView>(subscribe, read, () => 'real');
  const set = useCallback((next: AppView) => {
    try {
      if (next === 'real') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      // Private browsing: the view just doesn't stick.
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [view, set] as const;
}

/** The client whose name this device puts on the client demo, if any. */
export const useDemoClient = () => useSyncExternalStore(subscribe, readClient, () => null);
