import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDateTime } from "@/lib/display";
import { parseVariableDefs } from "@/lib/mailer/render";
import { Card, EmptyState, PageHeader, TableSkeleton } from "../_components/ui";

export default function TemplatesPage() {
  return (
    <div>
      <PageHeader
        title="模板"
        description="维护邮件模板、变量定义与发布版本"
        actions={
          <Link
            href="/templates/new"
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
          >
            新建模板
          </Link>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <TemplatesContent />
      </Suspense>
    </div>
  );
}

async function TemplatesContent() {
  await requireUser();
  const templates = await prisma.template.findMany({ orderBy: { updatedAt: "desc" } });

  return (
    <Card className="overflow-hidden">
      {templates.length === 0 ? (
        <EmptyState
          title="还没有模板"
          description="点击右上角“新建模板”创建第一封邮件模板。"
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-5 py-2.5 font-medium">模板</th>
                <th className="px-3 py-2.5 font-medium">标识</th>
                <th className="px-3 py-2.5 font-medium">状态</th>
                <th className="px-3 py-2.5 font-medium">版本</th>
                <th className="px-3 py-2.5 font-medium">变量</th>
                <th className="px-3 py-2.5 font-medium">更新时间</th>
                <th className="px-5 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {templates.map((template) => (
                <tr key={template.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3">
                    <Link
                      href={`/templates/${template.id}`}
                      className="font-medium text-slate-800 hover:text-sky-700"
                    >
                      {template.name}
                    </Link>
                    <div className="mt-0.5 max-w-[260px] truncate text-xs text-slate-400">
                      {template.subject}
                    </div>
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-slate-500">{template.slug}</td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${
                        template.status === "PUBLISHED"
                          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          : "bg-amber-50 text-amber-700 ring-amber-200"
                      }`}
                    >
                      {template.status === "PUBLISHED" ? "已发布" : "草稿"}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-500">
                    {template.currentVersion > 0 ? `v${template.currentVersion}` : "—"}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-500">
                    {parseVariableDefs(template.variables).length} 个
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                    {formatDateTime(template.updatedAt)}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <Link
                      href={`/templates/${template.id}`}
                      className="text-xs font-medium text-sky-600 hover:text-sky-700"
                    >
                      编辑
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
