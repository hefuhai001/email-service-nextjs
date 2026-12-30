import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { CardSkeleton, PageHeader } from "../_components/ui";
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

  return (
    <div className="space-y-4">
      <SmtpForm initial={initial} canWrite={user.role !== "VIEWER"} />
    </div>
  );
}
