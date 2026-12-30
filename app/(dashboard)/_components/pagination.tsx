import Link from "next/link";

export function Pagination({
  page,
  totalPages,
  makeHref,
}: {
  page: number;
  totalPages: number;
  makeHref: (page: number) => string;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-sm">
      <span className="text-xs text-slate-500">
        第 {page} / {totalPages} 页
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link
            href={makeHref(page - 1)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            上一页
          </Link>
        ) : (
          <span className="cursor-not-allowed rounded-lg border border-slate-100 px-3 py-1.5 text-xs text-slate-300">
            上一页
          </span>
        )}
        {page < totalPages ? (
          <Link
            href={makeHref(page + 1)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            下一页
          </Link>
        ) : (
          <span className="cursor-not-allowed rounded-lg border border-slate-100 px-3 py-1.5 text-xs text-slate-300">
            下一页
          </span>
        )}
      </div>
    </div>
  );
}
