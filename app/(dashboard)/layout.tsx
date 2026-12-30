import { Suspense, type ReactNode } from "react";
import { Sidebar } from "./_components/sidebar";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 lg:flex">
      <Suspense
        fallback={
          <div className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block" />
        }
      >
        <Sidebar />
      </Suspense>
      <div className="min-w-0 flex-1">
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
