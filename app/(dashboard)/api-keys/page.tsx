import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDateTime } from "@/lib/display";
import { Card, EmptyState, PageHeader, TableSkeleton } from "../_components/ui";
import { CreateApiKeyForm, RevokeKeyButton } from "./api-keys-client";

export default function ApiKeysPage() {
  return (
    <div>
      <PageHeader
        title="API Key"
        description="用于调用 /api/v1/emails 发送接口，请求头格式：Authorization: Bearer <key>"
      />
      <Suspense fallback={<TableSkeleton />}>
        <ApiKeysContent />
      </Suspense>
    </div>
  );
}

function keyStatus(key: { revokedAt: Date | null; expiresAt: Date | null }): {
  label: string;
  className: string;
} {
  if (key.revokedAt) {
    return { label: "已吊销", className: "bg-slate-100 text-slate-600 ring-slate-200" };
  }
  if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) {
    return { label: "已过期", className: "bg-amber-50 text-amber-700 ring-amber-200" };
  }
  return { label: "有效", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" };
}

async function ApiKeysContent() {
  const user = await requireUser();
  const keys = await prisma.apiKey.findMany({ orderBy: { createdAt: "desc" } });
  const canWrite = user.role !== "VIEWER";

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="mb-4 text-sm font-semibold text-slate-800">创建 API Key</h2>
        <CreateApiKeyForm canWrite={canWrite} />
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-800">已创建的 Key（{keys.length}）</h2>
        </div>
        {keys.length === 0 ? (
          <EmptyState title="还没有 API Key" description="创建一个 Key 后即可调用发信接口。" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">名称</th>
                  <th className="px-3 py-2.5 font-medium">Key 前缀</th>
                  <th className="px-3 py-2.5 font-medium">状态</th>
                  <th className="px-3 py-2.5 font-medium">最近使用</th>
                  <th className="px-3 py-2.5 font-medium">过期时间</th>
                  <th className="px-3 py-2.5 font-medium">创建时间</th>
                  <th className="px-5 py-2.5 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {keys.map((key) => {
                  const status = keyStatus(key);
                  return (
                    <tr key={key.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 font-medium text-slate-800">{key.name}</td>
                      <td className="px-3 py-3 font-mono text-xs text-slate-500">{key.keyPrefix}…</td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${status.className}`}
                        >
                          {status.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                        {formatDateTime(key.lastUsedAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                        {key.expiresAt ? formatDateTime(key.expiresAt) : "永不过期"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                        {formatDateTime(key.createdAt)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {!key.revokedAt ? <RevokeKeyButton id={key.id} canWrite={canWrite} /> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
