"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";

import { BRANDS, DEFAULT_BRAND_ID, type BrandDef, type BrandId } from "@/lib/brand";
import {
  readAccountBrand,
  rememberAccountBrand,
  writeBrandCookie,
} from "@/lib/brand-choice";

/**
 * The brand this page was rendered for, and the way to change it.
 *
 * The server decides the brand from a cookie and passes it down, so
 * there is no client-side guess and no flash. Changing it writes the
 * cookie and reloads: the name sits in the document title, the tab
 * icon and the translated catalogue, all of which come from the server.
 */
interface BrandContextValue {
  brand: BrandDef;
  /** Switch brand. `accountId` ties the choice to the business in use. */
  setBrand: (id: BrandId, accountId?: string | null) => void;
}

const BrandContext = createContext<BrandContextValue | null>(null);

export function BrandProvider({
  brandId,
  children,
}: {
  brandId: BrandId;
  children: ReactNode;
}) {
  const setBrand = useCallback(
    (id: BrandId, accountId?: string | null) => {
      rememberAccountBrand(accountId, id);
      if (id === brandId) return;
      writeBrandCookie(id);
      window.location.reload();
    },
    [brandId],
  );

  const value = useMemo(
    () => ({ brand: BRANDS[brandId], setBrand }),
    [brandId, setBrand],
  );
  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
}

export function useBrand(): BrandContextValue {
  const ctx = useContext(BrandContext);
  // Rendered outside the provider (a test, an isolated story): the
  // deployment's default, with a switch that does nothing.
  return ctx ?? { brand: BRANDS[DEFAULT_BRAND_ID], setBrand: () => {} };
}

const SYNC_KEY = "wacrm.brand.synced";

/**
 * Brings back the brand a business was last used with.
 *
 * Mounted inside the signed-in shell. When the business in use has a
 * remembered brand and the page was rendered with the other one — the
 * account was switched in another tab, say — it corrects the cookie
 * and reloads once. The session flag stops a browser that refuses
 * cookies from reloading forever.
 */
export function BrandAccountSync({ accountId }: { accountId: string | null }) {
  const { brand } = useBrand();

  useEffect(() => {
    if (!accountId) return;
    const wanted = readAccountBrand(accountId);
    if (!wanted || wanted === brand.id) return;
    const attempt = `${accountId}:${wanted}`;
    try {
      if (sessionStorage.getItem(SYNC_KEY) === attempt) return;
      sessionStorage.setItem(SYNC_KEY, attempt);
    } catch {
      return;
    }
    writeBrandCookie(wanted);
    window.location.reload();
  }, [accountId, brand.id]);

  return null;
}
