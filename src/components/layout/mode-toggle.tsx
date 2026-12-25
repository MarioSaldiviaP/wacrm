"use client";

import { Moon, Sun } from "lucide-react";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";

import { useTranslations } from "next-intl";

/** What the switch says and does. null: a brand that is one look has no other mode. */
function useModeSwitch() {
  const t = useTranslations("ModeToggle");
  const tAppearance = useTranslations("Settings.appearance");
  const { mode, toggleMode, locked } = useTheme();
  const goingTo = mode === "dark" ? "light" : "dark";
  return locked ? null : { mode, toggleMode, label: t("switchMode", { mode: tAppearance(`modes.${goingTo}`) }) };
}

/** The same switch as a row of a menu. */
export function ModeItem() {
  const to = useModeSwitch();
  if (!to) return null;
  return (
    <DropdownMenuItem closeOnClick={false} onClick={to.toggleMode}>
      {to.mode === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
      {to.label}
    </DropdownMenuItem>
  );
}

/**
 * Light/dark mode toggle — a single icon button that flips the app
 * between the two modes. Sun shows in light mode (click → go dark),
 * moon shows in dark mode (click → go light); the label always names
 * the destination so screen-reader users hear what the click does.
 *
 * 40×40 hit target to match the header's other touch controls.
 */
export function ModeToggle({ className }: { className?: string }) {
  const to = useModeSwitch();
  if (!to) return null;

  return (
    <button
      type="button"
      onClick={to.toggleMode}
      aria-label={to.label}
      title={to.label}
      className={cn(
        "flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground",
        className,
      )}
    >
      {to.mode === "dark" ? (
        <Moon className="h-5 w-5" />
      ) : (
        <Sun className="h-5 w-5" />
      )}
    </button>
  );
}
