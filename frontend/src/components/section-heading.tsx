import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** Navy pill link used beside Home section headings. */
export function SectionLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-2 rounded-full bg-feature-ink py-[9px] pr-3.5 pl-4 text-sm leading-5 font-bold text-white shadow-[0_2px_6px_-1px_rgba(10,15,31,0.18)] transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-px hover:shadow-[0_4px_10px_-2px_rgba(10,15,31,0.28)]"
    >
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5 text-gold" />
    </Link>
  );
}

/**
 * A Home section heading: title, hairline, then an optional link. When the
 * title and link do not fit on one line (a narrow phone), the link wraps
 * under the title instead of running past the screen edge.
 */
export function SectionHeading({
  id,
  title,
  action,
}: {
  id: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
      <h2 id={id} className="text-xl leading-7 font-bold tracking-[-0.025em]">
        {title}
      </h2>
      <span aria-hidden="true" className="h-px min-w-0 flex-1" />
      {action}
    </div>
  );
}
