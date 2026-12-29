import { Link, NavLink, Outlet } from "react-router-dom";

function navClass({ isActive }: { isActive: boolean }): string {
  return [
    "rounded-md px-3 py-2 text-sm font-medium transition-colors",
    isActive
      ? "bg-slate-800 text-amber-300"
      : "text-slate-300 hover:bg-slate-900 hover:text-white",
  ].join(" ");
}

export function AppLayout() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/95">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <Link to="/projects" className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-400 text-sm font-black text-slate-950">
              FQ
            </span>
            <span>
              <span className="block text-base font-semibold tracking-tight">
                FerrumQ
              </span>
              <span className="block text-xs text-slate-400">
                Code quality and security
              </span>
            </span>
          </Link>
          <nav aria-label="Navigation principale" className="flex gap-2">
            <NavLink to="/projects" className={navClass}>
              Projets
            </NavLink>
            <NavLink to="/quality-gates" className={navClass}>
              Quality Gates
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
