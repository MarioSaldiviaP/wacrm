"use client";

import { useEffect, useRef } from "react";

const BOX = '[data-slot="card"], .rounded-xl.bg-card';
const PRESSABLE = 'button, a, [role="button"], [role="tab"], [role="menuitem"]';

/**
 * The light that goes where you are (see THE LIGHT in globals.css). Tells
 * the box under the pointer that it is the one, and where the pointer is
 * inside it; and holds the gradients that lines are drawn with.
 */
export function Light() {
  const turning = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = turning.current;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let box: HTMLElement | null = null;
    // An SVG animation redraws the page while it runs, seen or not.
    svg?.pauseAnimations();

    const go = (e: PointerEvent) => {
      const at = e.type === "pointerleave" ? null : (e.target as Element | null);
      const next = at?.closest<HTMLElement>(BOX) ?? null;
      if (next !== box) {
        box?.removeAttribute("data-lit");
        next?.setAttribute("data-lit", "");
        box = next;
      }
      if (box) {
        const { left, top } = box.getBoundingClientRect();
        box.style.setProperty("--mx", `${e.clientX - left - box.clientLeft}px`);
        box.style.setProperty("--my", `${e.clientY - top - box.clientTop}px`);
      }
      if (at?.closest(PRESSABLE) && !still.matches) svg?.unpauseAnimations();
      else svg?.pauseAnimations();
    };
    const root = document.documentElement;
    root.addEventListener("pointermove", go, { passive: true });
    root.addEventListener("pointerleave", go);
    return () => {
      root.removeEventListener("pointermove", go);
      root.removeEventListener("pointerleave", go);
    };
  }, []);

  const stops = ["--flow-1", "--flow-2", "--flow-3"].map((flow, i) => (
    <stop key={flow} offset={`${i * 50}%`} style={{ stopColor: `var(${flow})` }} />
  ));
  // Icons draw themselves on a 24 by 24 sheet.
  const sheet = { gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: 24, y2: 24 } as const;
  return (
    <svg ref={turning} aria-hidden width="0" height="0" className="absolute">
      <defs>
        <linearGradient id="aurora-still" data-aurora {...sheet}>{stops}</linearGradient>
        <linearGradient id="aurora-turn" {...sheet}>
          {stops}
          <animateTransform attributeName="gradientTransform" type="rotate" from="0 12 12" to="360 12 12" dur="2.8s" repeatCount="indefinite" />
        </linearGradient>
        {/* From one side to the other of whatever it draws. */}
        <linearGradient id="aurora-wide" data-aurora gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100%" y2="0">{stops}</linearGradient>
      </defs>
    </svg>
  );
}
