import { cn } from "@/lib/utils";

/** The name of a page. It says where you are and steps back: the page is what matters. */
export function Title({ children, className }: { children: string; className?: string }) {
  return <h1 className={cn("page-title", className)}>{children}</h1>;
}
