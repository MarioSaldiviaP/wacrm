import { cn } from "@/lib/utils";

/** The name of a page, and where its brand shows: its first word wears the light, and a very short one brings the next along. */
export function Title({ children, className }: { children: string; className?: string }) {
  const [, lead, rest] = children.match(/^(\S{1,3}\s+\S+|\S+)(.*)$/) ?? [children, children, ""];
  return (
    <h1 className={cn("page-title", className)}>
      <b>{lead}</b>
      {rest}
    </h1>
  );
}
