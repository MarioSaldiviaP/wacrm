'use client';

import { useCallback, useSyncExternalStore } from 'react';

// Demo mode: the screens show sample data instead of the account's own.
// Device-scoped, like the theme. Nothing is written or sent while on.
const KEY = 'wsp-demo-mode';
const EVENT = 'wsp-demo-mode';

const read = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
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

export function useDemoMode() {
  const on = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((next: boolean) => {
    try {
      if (next) localStorage.setItem(KEY, '1');
      else localStorage.removeItem(KEY);
    } catch {
      // Private browsing: the mode just doesn't stick.
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set] as const;
}
