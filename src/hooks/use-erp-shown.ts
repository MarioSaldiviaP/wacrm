'use client';

import { useCallback, useSyncExternalStore } from 'react';

// Whether a demo shows what the ERP knows: with it, or the CRM on its own.
// Device-scoped, like the theme. On until it is turned off.
const KEY = 'wsp-demo-erp';

const read = () => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(KEY, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(KEY, onChange);
    window.removeEventListener('storage', onChange);
  };
};

export function useErpShown() {
  const shown = useSyncExternalStore(subscribe, read, () => true);
  const set = useCallback((next: boolean) => {
    try {
      localStorage.setItem(KEY, next ? '1' : '0');
    } catch {
      // Private browsing: the choice just doesn't stick.
    }
    window.dispatchEvent(new Event(KEY));
  }, []);
  return [shown, set] as const;
}
