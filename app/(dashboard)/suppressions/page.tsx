import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDateTime } from "@/lib/display";
import { Card, EmptyState, PageHeader, TableSkeleton } from "../_components/ui";
import { AddSuppressionForm, DeleteSuppressionButton } from "./suppressions-client";

const REASON_LABELS: Record<string, string> = {
  BOUNCE: "退信",
  COMPLAINT: "投诉",
  MANUAL: "手动添加",
};

const REASON_STYLES: Record<string, string> = {
  BOUNCE: "bg-rose-50 text-rose-700 ring-rose-200",
  COMPLAINT: "bg-amber-50 text-amber-700 ring-amber-200",
  MANUAL: "bg-slate-100 text-slate-600 ring-slate-200",
};

export default function SuppressionsPage() {
  return (
    <div>
      <PageHeader
        title="抑制名单"
        description="名单中的邮箱不会被发送邮件；退信与投诉回执会自动加入该名单"
      />
      <Suspense fallback={<TableSkeleton />}>
        <SuppressionsContent />
      </Suspense>
    </div>
  );
}

async function SuppressionsContent() {
  const user = await requireUser();
  const canWrite = user.role !== "VIEWER";
  const suppressions = await prisma.suppression.findMany({ orderBy: { createdAt: "desc" } });

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="mb-4 text-sm font-semibold text-slate-800">添加抑制地址</h2>
        <AddSuppressionForm canWrite={canWrite} />
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-800">名单（{suppressions.length}）</h2>
        </div>
        {suppressions.length === 0 ? (
          <EmptyState title="抑制名单为空" description="退信或投诉的收件人会自动出现在这里。" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">邮箱</th>
                  <th className="px-3 py-2.5 font-medium">原因</th>
                  <th className="px-3 py-2.5 font-medium">备注</th>
                  <th className="px-3 py-2.5 font-medium">添加时间</th>
                  <th className="px-5 py-2.5 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppressions.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-medium text-slate-800">{item.email}</td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${
                          REASON_STYLES[item.reason] ?? "bg-slate-100 text-slate-600 ring-slate-200"
                        }`}
                      >
                        {REASON_LABELS[item.reason] ?? item.reason}
                      </span>
                    </td>
                    <td className="max-w-[240px] truncate px-3 py-3 text-xs text-slate-500">
                      {item.note ?? "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                      {formatDateTime(item.createdAt)}
                    </td>
                    <td className="px-5 py-3">
                      <DeleteSuppressionButton id={item.id} canWrite={canWrite} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
