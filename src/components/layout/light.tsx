/** The brand's gradient to draw the lines of an icon with (a 24 by 24 sheet). */
export function Light() {
  const stops = ["--flow-1", "--flow-2", "--flow-3"].map((flow, i) => (
    <stop key={flow} offset={`${i * 50}%`} style={{ stopColor: `var(${flow})` }} />
  ));
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <defs>
        <linearGradient id="aurora-still" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="24">{stops}</linearGradient>
      </defs>
    </svg>
  );
}
