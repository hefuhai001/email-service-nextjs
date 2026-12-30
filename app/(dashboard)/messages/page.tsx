import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import {
  EMAIL_STATUSES,
  formatDateTime,
  formatRecipients,
  statusLabel,
  truncate,
} from "@/lib/display";
import { Pagination } from "../_components/pagination";
import { Card, EmptyState, PageHeader, StatusBadge, TableSkeleton } from "../_components/ui";

const PAGE_SIZE = 20;

interface SearchParams {
  status?: string;
  q?: string;
  page?: string;
}

export default function MessagesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <div>
      <PageHeader title="发送记录" description="查看每一封邮件的状态、投递时间与失败原因" />
      <Suspense fallback={<TableSkeleton />}>
        <MessagesContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function buildQuery(status: string, q: string, page?: number): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (q) params.set("q", q);
  if (page && page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/messages?${query}` : "/messages";
}

async function MessagesContent({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser();
  const params = await searchParams;
  const status = typeof params.status === "string" ? params.status : "";
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const page = Math.max(1, Number.parseInt(typeof params.page === "string" ? params.page : "1", 10) || 1);

  const where: Prisma.EmailMessageWhereInput = {};
  if (status && (EMAIL_STATUSES as readonly string[]).includes(status)) {
    where.status = status as Prisma.EnumEmailStatusFilter["equals"];
  }
  if (q) {
    where.OR = [{ subject: { contains: q } }, { id: { contains: q } }];
  }

  const [total, messages] = await Promise.all([
    prisma.emailMessage.count({ where }),
    prisma.emailMessage.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form method="GET" className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <label htmlFor="q" className="mb-1 block text-xs font-medium text-slate-500">
              搜索
            </label>
            <input
              id="q"
              name="q"
              defaultValue={q}
              placeholder="按主题或消息 ID 搜索"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
            />
          </div>
          <div>
            <label htmlFor="status" className="mb-1 block text-xs font-medium text-slate-500">
              状态
            </label>
            <select
              id="status"
              name="status"
              defaultValue={status}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
            >
              <option value="">全部状态</option>
              {EMAIL_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {statusLabel(item)}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-700"
          >
            筛选
          </button>
          {status || q ? (
            <Link
              href="/messages"
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 hover:text-slate-800"
            >
              重置
            </Link>
          ) : null}
        </form>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <span className="text-sm text-slate-500">
            共 <span className="font-semibold text-slate-800">{total}</span> 条记录
          </span>
        </div>
        {messages.length === 0 ? (
          <EmptyState
            title="没有符合条件的发送记录"
            description="调整筛选条件，或通过 API 提交一封新邮件。"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">状态</th>
                  <th className="px-3 py-2.5 font-medium">主题</th>
                  <th className="px-3 py-2.5 font-medium">收件人</th>
                  <th className="px-3 py-2.5 font-medium">尝试</th>
                  <th className="px-3 py-2.5 font-medium">创建时间</th>
                  <th className="px-5 py-2.5 font-medium">定时 / 发送时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {messages.map((message) => (
                  <tr key={message.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <StatusBadge status={message.status} />
                    </td>
                    <td className="max-w-[240px] px-3 py-3">
                      <Link
                        href={`/messages/${message.id}`}
                        className="font-medium text-slate-800 hover:text-sky-700"
                      >
                        {truncate(message.subject, 36)}
                      </Link>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {message.id.slice(0, 8)}
                      </div>
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-3 text-slate-500">
                      {formatRecipients(message.to)}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-500">
                      {message.attempts} / {message.maxAttempts}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                      {formatDateTime(message.createdAt)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-500">
                      {message.scheduledAt && message.status === "SCHEDULED"
                        ? formatDateTime(message.scheduledAt)
                        : formatDateTime(message.sentAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          page={page}
          totalPages={totalPages}
          makeHref={(target) => buildQuery(status, q, target)}
        />
      </Card>
    </div>
  );
}
