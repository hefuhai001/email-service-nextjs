import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import {
  eventLabel,
  formatBytes,
  formatDateTime,
  formatRecipients,
} from "@/lib/display";
import { parseStoredAttachments } from "@/lib/storage";
import { Card, CardSkeleton, PageHeader, StatusBadge } from "../../_components/ui";
import { MessageActions } from "./message-actions";

export default function MessageDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div>
      <Suspense
        fallback={
          <div className="space-y-4">
            <CardSkeleton className="h-16" />
            <CardSkeleton className="h-64" />
            <CardSkeleton className="h-80" />
          </div>
        }
      >
        <MessageDetail params={params} />
      </Suspense>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-700">{children}</dd>
    </div>
  );
}

async function MessageDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const message = await prisma.emailMessage.findUnique({
    where: { id },
    include: { events: { orderBy: { createdAt: "asc" } } },
  });
  if (!message) notFound();

  const attachments = parseStoredAttachments(message.attachments);
  const cancellable = ["SCHEDULED", "PENDING", "QUEUED"].includes(message.status);
  const canReplay = message.status === "FAILED";
  const fromDisplay = message.fromName
    ? `${message.fromName} <${message.fromEmail}>`
    : message.fromEmail;

  return (
    <div className="space-y-5">
      <div>
        <Link href="/messages" className="text-xs font-medium text-sky-600 hover:text-sky-700">
          ← 返回发送记录
        </Link>
        <PageHeader
          title={message.subject}
          description={`消息 ID：${message.id}`}
          actions={<StatusBadge status={message.status} />}
        />
      </div>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <dl className="grid flex-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="发件人">{fromDisplay}</Field>
            <Field label="收件人">{formatRecipients(message.to)}</Field>
            <Field label="抄送 / 密送">
              {formatRecipients(message.cc)}
              {Array.isArray(message.bcc) && message.bcc.length > 0
                ? ` · 密送 ${formatRecipients(message.bcc)}`
                : ""}
            </Field>
            <Field label="回复地址">{message.replyTo ?? "—"}</Field>
            <Field label="尝试次数">
              {message.attempts} / {message.maxAttempts}
            </Field>
            <Field label="创建时间">{formatDateTime(message.createdAt)}</Field>
            <Field label="定时发送时间">
              {message.scheduledAt ? formatDateTime(message.scheduledAt) : "—"}
            </Field>
            <Field label="入队时间">{formatDateTime(message.queuedAt)}</Field>
            <Field label="发送时间">{formatDateTime(message.sentAt)}</Field>
            <Field label="送达时间">{formatDateTime(message.deliveredAt)}</Field>
            <Field label="失败时间">{formatDateTime(message.failedAt)}</Field>
            <Field label="服务商消息 ID">
              <span className="font-mono text-xs">{message.providerMessageId ?? "—"}</span>
            </Field>
          </dl>
        </div>

        {message.lastError ? (
          <div className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-rose-100">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-rose-500">
              最近一次错误
            </div>
            <p className="break-words">{message.lastError}</p>
          </div>
        ) : null}

        <div className="mt-5 border-t border-slate-100 pt-4">
          <MessageActions id={message.id} cancellable={cancellable} canReplay={canReplay} />
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="p-5 lg:col-span-3">
          <h2 className="mb-3 text-sm font-semibold text-slate-800">邮件内容</h2>
          {message.html ? (
            <iframe
              title="邮件内容预览"
              sandbox=""
              srcDoc={message.html}
              className="h-[460px] w-full rounded-lg border border-slate-200 bg-white"
            />
          ) : (
            <pre className="max-h-[460px] overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
              {message.text ?? "（无正文）"}
            </pre>
          )}
          {message.text ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-700">
                纯文本内容
              </summary>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                {message.text}
              </pre>
            </details>
          ) : null}

          {attachments.length > 0 ? (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-500">
                附件（{attachments.length}）
              </div>
              <ul className="space-y-1.5">
                {attachments.map((attachment) => (
                  <li
                    key={attachment.id}
                    className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-slate-700">{attachment.filename}</span>
                    <span className="text-slate-400">
                      {attachment.contentType} · {formatBytes(attachment.size)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-800">状态时间线</h2>
            <ol className="relative space-y-4 border-l border-slate-200 pl-4">
              {message.events.map((event) => (
                <li key={event.id} className="relative">
                  <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-sky-500" />
                  <div className="text-sm font-medium text-slate-700">{eventLabel(event.type)}</div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    {formatDateTime(event.createdAt)}
                  </div>
                  {event.detail ? (
                    <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-500">
                      {JSON.stringify(event.detail, null, 2)}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ol>
          </Card>

          {message.metadata ? (
            <Card className="p-5">
              <h2 className="mb-2 text-sm font-semibold text-slate-800">业务元数据</h2>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                {JSON.stringify(message.metadata, null, 2)}
              </pre>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
