import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";

export type SmtpSecurityMode = "SSL_TLS" | "STARTTLS" | "NONE";

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurityMode;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  replyTo: string | null;
}

export async function getSmtpConfig(): Promise<ResolvedSmtpConfig> {
  const row = await prisma.smtpSetting.findUnique({ where: { id: 1 } });
  if (row) {
    return {
      host: row.host,
      port: row.port,
      security: row.security as SmtpSecurityMode,
      username: row.username,
      password: row.passwordEnc ? decryptSecret(row.passwordEnc) : "",
      fromName: row.fromName,
      fromEmail: row.fromEmail,
      replyTo: row.replyTo,
    };
  }

  const env = getEnv();
  const security: SmtpSecurityMode = env.SMTP_SECURE
    ? "SSL_TLS"
    : env.SMTP_PORT === 587
      ? "STARTTLS"
      : "NONE";
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    security,
    username: env.SMTP_USER,
    password: env.SMTP_PASS,
    fromName: env.MAIL_FROM_NAME,
    fromEmail: env.MAIL_FROM_EMAIL,
    replyTo: null,
  };
}
