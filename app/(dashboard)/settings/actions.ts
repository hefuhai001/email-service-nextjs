"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { requireWriter } from "@/lib/auth/session";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { closeMailProvider } from "@/lib/mailer";
import type { ResolvedSmtpConfig } from "@/lib/mailer/config";
import { SmtpProvider } from "@/lib/mailer/smtp";

export interface SettingsState {
  error?: string;
  success?: string;
}

const smtpSchema = z.object({
  host: z.string().trim().min(1, "SMTP 服务器不能为空").max(255),
  port: z.coerce.number().int().min(1, "端口无效").max(65535, "端口无效"),
  security: z.enum(["SSL_TLS", "STARTTLS", "NONE"]),
  username: z.string().trim().max(255).optional().default(""),
  password: z.string().max(500).optional().default(""),
  fromName: z.string().trim().min(1, "发件人名称不能为空").max(120),
  fromEmail: z.email("发件邮箱格式不正确"),
  replyTo: z.union([z.email("回复地址格式不正确"), z.literal("")]).optional(),
});

type ParsedSmtp = z.infer<typeof smtpSchema>;

function parseForm(formData: FormData): { data: ParsedSmtp } | { error: string } {
  const parsed = smtpSchema.safeParse({
    host: String(formData.get("host") ?? ""),
    port: String(formData.get("port") ?? ""),
    security: String(formData.get("security") ?? "STARTTLS"),
    username: String(formData.get("username") ?? ""),
    password: String(formData.get("password") ?? ""),
    fromName: String(formData.get("fromName") ?? ""),
    fromEmail: String(formData.get("fromEmail") ?? ""),
    replyTo: String(formData.get("replyTo") ?? ""),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues.map((issue) => issue.message).join("；") };
  }
  return { data: parsed.data };
}

export async function saveSmtpSettingsAction(
  _prev: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const input = parsed.data;

  try {
    const existing = await prisma.smtpSetting.findUnique({ where: { id: 1 } });
    const passwordEnc = input.password
      ? encryptSecret(input.password)
      : (existing?.passwordEnc ?? "");
    await prisma.smtpSetting.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        host: input.host,
        port: input.port,
        security: input.security,
        username: input.username,
        passwordEnc,
        fromName: input.fromName,
        fromEmail: input.fromEmail,
        replyTo: input.replyTo || null,
      },
      update: {
        host: input.host,
        port: input.port,
        security: input.security,
        username: input.username,
        passwordEnc,
        fromName: input.fromName,
        fromEmail: input.fromEmail,
        replyTo: input.replyTo || null,
      },
    });
    closeMailProvider();
    refresh();
    return { success: "SMTP 设置已保存，新发送的邮件将使用最新配置" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "保存失败" };
  }
}

async function resolveSubmittedConfig(input: ParsedSmtp): Promise<ResolvedSmtpConfig> {
  let password = input.password;
  if (!password) {
    const existing = await prisma.smtpSetting.findUnique({ where: { id: 1 } });
    if (existing?.passwordEnc) {
      try {
        password = decryptSecret(existing.passwordEnc);
      } catch {
        password = "";
      }
    }
  }
  return {
    host: input.host,
    port: input.port,
    security: input.security,
    username: input.username,
    password,
    fromName: input.fromName,
    fromEmail: input.fromEmail,
    replyTo: input.replyTo || null,
  };
}

export async function testSmtpConnectionAction(
  _prev: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const config = await resolveSubmittedConfig(parsed.data);
  const provider = new SmtpProvider(config);
  try {
    await provider.verify();
    return { success: "SMTP 连接测试成功，认证与服务器响应正常" };
  } catch (err) {
    return { error: `SMTP 连接测试失败：${err instanceof Error ? err.message : "未知错误"}` };
  } finally {
    provider.close();
  }
}

export async function sendTestEmailAction(
  _prev: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const recipient = z.email().safeParse(String(formData.get("testRecipient") ?? "").trim());
  if (!recipient.success) return { error: "请填写有效的测试收件人邮箱" };
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const config = await resolveSubmittedConfig(parsed.data);
  const provider = new SmtpProvider(config);
  const domain = config.fromEmail.split("@")[1] || "localhost";
  const text = `这是一封来自邮件服务的 SMTP 配置测试邮件（${config.host}:${config.port}，${config.security}）。`;
  try {
    const result = await provider.send({
      fromName: config.fromName,
      fromEmail: config.fromEmail,
      replyTo: config.replyTo,
      to: [recipient.data],
      subject: "SMTP 配置测试邮件",
      html: `<p>${text}</p>`,
      text,
      messageId: `<smtp-test-${randomUUID()}@${domain}>`,
    });
    return {
      success: `测试邮件已发送成功（SMTP 已接受，Message-ID：${result.providerMessageId}）`,
    };
  } catch (err) {
    return { error: `测试邮件发送失败：${err instanceof Error ? err.message : "未知错误"}` };
  } finally {
    provider.close();
  }
}
