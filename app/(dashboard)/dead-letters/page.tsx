import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDateTime, formatRecipients, truncate } from "@/lib/display";
import { getQueue } from "@/lib/queue/client";
import { QUEUES } from "@/lib/queue/topology";
import { Card, EmptyState, PageHeader, TableSkeleton } from "../_components/ui";
import { PurgeDlqButton, ReplayButton } from "./dead-letters-client";

export default function DeadLettersPage() {
  return (
    <div>
      <PageHeader
        title="死信队列"
        description="重试耗尽或永久失败的邮件会进入这里，可查看原因并重新入队"
      />
      <Suspense fallback={<TableSkeleton />}>
        <DeadLettersContent />
      </Suspense>
    </div>
  );
}

async function DeadLettersContent() {
  const user = await requireUser();
  const canWrite = user.role !== "VIEWER";

  let dlqMessages: number | null = null;
  try {
    const stats = await getQueue().queueStats();
    dlqMessages = stats.find((stat) => stat.queue === QUEUES.dead)?.messages ?? 0;
  } catch {
    dlqMessages = null;
  }

  const [total, failed] = await Promise.all([
    prisma.emailMessage.count({ where: { status: "FAILED" } }),
    prisma.emailMessage.findMany({
      where: { status: "FAILED" },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
  ]);

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <div>
            <div className="text-xs text-slate-400">数据库中的失败记录</div>
            <div className="mt-0.5 text-xl font-semibold text-rose-700">{total}</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">RabbitMQ 死信队列消息数</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-800">
              {dlqMessages === null ? "不可用" : dlqMessages}
            </div>
          </div>
        </div>
        <PurgeDlqButton canWrite={canWrite} count={dlqMessages ?? 0} />
      </Card>

      <p className="rounded-lg bg-sky-50 px-4 py-2.5 text-xs leading-relaxed text-sky-800 ring-1 ring-sky-100">
        重新入队以数据库记录为准：会把该邮件的尝试次数清零并重新投递到发送队列；死信队列中对应的旧消息可在确认后清空。
      </p>

      <Card className="overflow-hidden">
        {failed.length === 0 ? (
          <EmptyState title="没有失败的邮件" description="所有邮件都发送成功或正在处理中。" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">主题</th>
                  <th className="px-3 py-2.5 font-medium">收件人</th>
                  <th className="px-3 py-2.5 font-medium">尝试</th>
                  <th className="px-3 py-2.5 font-medium">失败原因</th>
                  <th className="px-3 py-2.5 font-medium">失败时间</th>
                  <th className="px-5 py-2.5 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {failed.map((message) => (
                  <tr key={message.id} className="align-top hover:bg-slate-50/70">
                    <td className="max-w-[200px] px-5 py-3">
                      <Link
                        href={`/messages/${message.id}`}
                        className="font-medium text-slate-800 hover:text-sky-700"
                      >
                        {truncate(message.subject, 30)}
                      </Link>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {message.id.slice(0, 8)}
                      </div>
                    </td>
                    <td className="max-w-[160px] truncate px-3 py-3 text-xs text-slate-500">
                      {formatRecipients(message.to)}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-500">
                      {message.attempts} / {message.maxAttempts}
                    </td>
                    <td className="max-w-[260px] px-3 py-3">
                      <p className="line-clamp-2 text-xs text-rose-700" title={message.lastError ?? ""}>
                        {message.lastError ?? "未知错误"}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                      {formatDateTime(message.failedAt ?? message.updatedAt)}
                    </td>
                    <td className="px-5 py-3">
                      <ReplayButton id={message.id} canWrite={canWrite} />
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
