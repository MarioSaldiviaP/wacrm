/** Why people don't buy, counted. Picking one shows who said it. */
export function ReasonChips({
  label,
  reasons,
  picked,
  onPick,
  note,
}: {
  label: string
  reasons: [why: string, count: number][]
  picked: string | null
  onPick: (why: string | null) => void
  /** One more fact about a reason, e.g. the money held back by it. */
  note?: (why: string) => string | null
}) {
  if (reasons.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {reasons.map(([why, count]) => (
        <button key={why} type="button" aria-pressed={picked === why} onClick={() => onPick(picked === why ? null : why)} className="pill">
          {why} <b>{count}</b>
          {note?.(why) && <b>{note(why)}</b>}
        </button>
      ))}
    </div>
  )
}
