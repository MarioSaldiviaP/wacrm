import { cn } from "@/lib/utils";

/**
 * The name of a page: big, light, and its first word in the brand's
 * light. One too short to carry it takes the next along.
 */
export function Title({ children, className }: { children: string; className?: string }) {
  const [, lead, rest] = children.match(/^(\S{1,3}\s+\S+|\S+)(.*)$/) ?? [, children, ""];
  return (
    <h1 className={cn("page-title", className)}>
      <span className="hero-count">{lead}</span>
      {rest}
    </h1>
  );
}
