import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDateTime, formatRecipients, truncate } from "@/lib/display";
import { getQueue } from "@/lib/queue/client";
import { QUEUES } from "@/lib/queue/topology";
import { hoursAgo } from "@/lib/time";
import {
  Card,
  CardSkeleton,
  EmptyState,
  PageHeader,
  StatusBadge,
} from "./_components/ui";

const QUEUE_LABELS: Record<string, string> = {
  [QUEUES.send]: "发送队列",
  [QUEUES.webhook]: "回执队列",
  [QUEUES.retry5s]: "重试 · 5 秒",
  [QUEUES.retry30s]: "重试 · 30 秒",
  [QUEUES.retry5m]: "重试 · 5 分钟",
  [QUEUES.dead]: "死信队列",
};

export default function OverviewPage() {
  return (
    <div>
      <PageHeader title="概览" description="邮件发送情况与队列状态总览" />
      <Suspense fallback={<OverviewSkeleton />}>
        <OverviewContent />
      </Suspense>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <CardSkeleton className="h-80" />
        </div>
        <CardSkeleton className="h-80" />
      </div>
    </div>
  );
}

async function OverviewContent() {
  await requireUser();

  const since = hoursAgo(24);
  const [total, sent24h, delivered, failed, active, scheduled, recent] = await Promise.all([
    prisma.emailMessage.count(),
    prisma.emailMessage.count({ where: { sentAt: { gte: since } } }),
    prisma.emailMessage.count({ where: { status: "DELIVERED" } }),
    prisma.emailMessage.count({ where: { status: "FAILED" } }),
    prisma.emailMessage.count({ where: { status: { in: ["PENDING", "QUEUED", "SENDING"] } } }),
    prisma.emailMessage.count({ where: { status: "SCHEDULED" } }),
    prisma.emailMessage.findMany({ orderBy: { createdAt: "desc" }, take: 8 }),
  ]);

  let queueStats: Awaited<ReturnType<ReturnType<typeof getQueue>["queueStats"]>> | null = null;
  try {
    queueStats = await getQueue().queueStats();
  } catch {
    queueStats = null;
  }

  const stats = [
    { label: "发送记录总数", value: total, hint: "全部历史邮件", tone: "text-slate-900" },
    { label: "近 24 小时已发送", value: sent24h, hint: "SMTP 已接受", tone: "text-sky-700" },
    { label: "已确认送达", value: delivered, hint: "收到回执", tone: "text-emerald-700" },
    { label: "发送失败", value: failed, hint: "重试耗尽或永久失败", tone: "text-rose-700" },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label} className="p-5">
            <div className="text-xs font-medium text-slate-500">{stat.label}</div>
            <div className={`mt-2 text-3xl font-semibold tracking-tight ${stat.tone}`}>
              {stat.value.toLocaleString("zh-CN")}
            </div>
            <div className="mt-1.5 text-xs text-slate-400">{stat.hint}</div>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-sm">
        <span>
          处理中 <span className="font-semibold text-sky-700">{active}</span>
        </span>
        <span>
          定时待发 <span className="font-semibold text-violet-700">{scheduled}</span>
        </span>
        <Link href="/messages" className="ml-auto text-xs font-medium text-sky-600 hover:text-sky-700">
          查看全部发送记录 →
        </Link>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="overflow-hidden lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-800">最近发送记录</h2>
            <Link href="/messages" className="text-xs font-medium text-sky-600 hover:text-sky-700">
              全部
            </Link>
          </div>
          {recent.length === 0 ? (
            <EmptyState
              title="还没有发送记录"
              description="通过 API 提交邮件后，记录会显示在这里。"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">主题</th>
                    <th className="px-3 py-2.5 font-medium">收件人</th>
                    <th className="px-3 py-2.5 font-medium">状态</th>
                    <th className="px-5 py-2.5 font-medium">创建时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recent.map((message) => (
                    <tr key={message.id} className="hover:bg-slate-50/70">
                      <td className="max-w-[220px] px-5 py-3">
                        <Link
                          href={`/messages/${message.id}`}
                          className="font-medium text-slate-800 hover:text-sky-700"
                        >
                          {truncate(message.subject, 34)}
                        </Link>
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 text-slate-500">
                        {formatRecipients(message.to)}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge status={message.status} />
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-500">
                        {formatDateTime(message.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-800">队列状态</h2>
          </div>
          {queueStats === null ? (
            <EmptyState
              title="RabbitMQ 暂不可用"
              description="请检查 RabbitMQ 服务是否运行，以及 RABBITMQ_URL 配置是否正确。"
            />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {queueStats.map((stat) => (
                <li key={stat.queue} className="flex items-center justify-between px-5 py-2.5">
                  <span className="text-slate-600">{QUEUE_LABELS[stat.queue] ?? stat.queue}</span>
                  <span className="flex items-center gap-3 text-xs">
                    <span className="text-slate-400">消费者 {stat.consumers}</span>
                    <span
                      className={`inline-flex min-w-8 justify-center rounded-full px-2 py-0.5 font-medium ${
                        stat.messages > 0
                          ? stat.queue === QUEUES.dead
                            ? "bg-rose-50 text-rose-700"
                            : "bg-sky-50 text-sky-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {stat.messages}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
