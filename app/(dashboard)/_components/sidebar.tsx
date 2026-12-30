import { logoutAction } from "@/app/login/actions";
import { requireUser, ROLE_LABELS } from "@/lib/auth/session";
import { NavLinks } from "./nav";

export async function Sidebar() {
  const user = await requireUser();

  return (
    <aside className="border-b border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-b-0 lg:border-r">
      <div className="flex items-center gap-2.5 px-5 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4.5 w-4.5">
            <rect x="3" y="5" width="18" height="14" rx="2.5" />
            <path d="m4 7 8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div>
          <div className="text-sm font-semibold text-slate-900">邮件服务</div>
          <div className="text-[11px] text-slate-400">Mail Service Console</div>
        </div>
      </div>

      <div className="px-3 pb-3 lg:flex-1">
        <NavLinks />
      </div>

      <div className="border-t border-slate-200 px-4 py-3.5">
        <div className="text-sm font-medium text-slate-800">{user.name}</div>
        <div className="truncate text-xs text-slate-500">
          {user.email} · {ROLE_LABELS[user.role]}
        </div>
        <form action={logoutAction} className="mt-2.5">
          <button
            type="submit"
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          >
            退出登录
          </button>
        </form>
      </div>
    </aside>
  );
}
