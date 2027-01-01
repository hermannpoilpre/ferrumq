import { Fragment } from "react";
import { Link } from "react-router-dom";

export interface BreadcrumbItem {
  label: string;
  to?: string;
  title?: string;
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Fil d’Ariane" className="min-w-0">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-400">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          const displayTitle = item.title ?? item.label;
          return (
            <Fragment key={(item.to ?? "current") + "-" + item.label + "-" + String(index)}>
              {index > 0 ? (
                <li aria-hidden="true" className="select-none text-slate-600">
                  /
                </li>
              ) : null}
              <li className="flex min-w-0 items-center">
                {isLast || !item.to ? (
                  <span
                    aria-current={isLast ? "page" : undefined}
                    title={displayTitle}
                    className={
                      "block max-w-[18rem] truncate " +
                      (isLast
                        ? "font-medium text-slate-200"
                        : "text-slate-400")
                    }
                  >
                    {item.label}
                  </span>
                ) : (
                  <Link
                    to={item.to}
                    title={displayTitle}
                    className="block max-w-[18rem] truncate text-slate-300 transition-colors hover:text-amber-200"
                  >
                    {item.label}
                  </Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
