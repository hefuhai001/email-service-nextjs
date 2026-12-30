import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { Card, CardSkeleton, PageHeader } from "../_components/ui";
import { SmtpForm, type SmtpFormInitial } from "./smtp-form";

export default function SettingsPage() {
  return (
    <div>
      <PageHeader
        title="SMTP 设置"
        description="配置发件服务器与发件邮箱，所有通过本系统发送的邮件都会使用此配置"
      />
      <Suspense
        fallback={
          <div className="space-y-4">
            <CardSkeleton className="h-72" />
            <CardSkeleton className="h-48" />
          </div>
        }
      >
        <SettingsContent />
      </Suspense>
    </div>
  );
}

async function SettingsContent() {
  const user = await requireUser();
  const row = await prisma.smtpSetting.findUnique({ where: { id: 1 } });

  let initial: SmtpFormInitial;
  if (row) {
    initial = {
      host: row.host,
      port: row.port,
      security: row.security,
      username: row.username,
      fromName: row.fromName,
      fromEmail: row.fromEmail,
      replyTo: row.replyTo ?? "",
      hasPassword: Boolean(row.passwordEnc),
    };
  } else {
    const env = getEnv();
    initial = {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      security: env.SMTP_SECURE ? "SSL_TLS" : env.SMTP_PORT === 587 ? "STARTTLS" : "NONE",
      username: env.SMTP_USER,
      fromName: env.MAIL_FROM_NAME,
      fromEmail: env.MAIL_FROM_EMAIL,
      replyTo: "",
      hasPassword: Boolean(env.SMTP_PASS),
    };
  }

  const securityLabels: Record<string, string> = {
    SSL_TLS: "启用 SSL/TLS",
    STARTTLS: "关闭 SSL/TLS，使用 STARTTLS",
    NONE: "不加密",
  };

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">当前生效配置</h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-500">
            {row ? "来源：数据库配置（优先于 .env）" : "来源：.env 环境变量"}
          </span>
        </div>
        <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-slate-400">SMTP 服务器 / 端口</dt>
            <dd className="mt-0.5 break-all font-medium text-slate-800">
              {initial.host}:{initial.port}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-400">SSL/TLS 加密</dt>
            <dd className="mt-0.5 font-medium text-slate-800">
              {securityLabels[initial.security] ?? initial.security}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-400">邮箱账号</dt>
            <dd className="mt-0.5 break-all font-medium text-slate-800">
              {initial.username || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-400">发件邮箱</dt>
            <dd className="mt-0.5 break-all font-medium text-slate-800">
              {initial.fromName} &lt;{initial.fromEmail}&gt;
            </dd>
          </div>
        </dl>
      </Card>
      <SmtpForm initial={initial} canWrite={user.role !== "VIEWER"} />
    </div>
  );
}
