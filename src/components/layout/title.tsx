import { cn } from "@/lib/utils";

/** The name of a page: big, light, and its first word in the brand's light. */
export function Title({ children, className }: { children: string; className?: string }) {
  const [first, ...rest] = children.split(" ");
  return (
    <h1 className={cn("page-title", className)}>
      <span className="hero-count">{first}</span>
      {rest.length > 0 && ` ${rest.join(" ")}`}
    </h1>
  );
}
