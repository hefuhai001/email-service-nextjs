"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireWriter } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { EmailServiceError, sendEmailDirect } from "@/lib/email/service";
import type { Prisma } from "@/lib/generated/prisma/client";
import { parseVariableDefs, renderTemplate, TemplateRenderError } from "@/lib/mailer/render";
import { templateInputSchema, type TemplateInput } from "@/lib/validation/email";

export interface TemplatePreview {
  subject: string;
  html: string;
  text: string;
}

export interface TemplateFormState {
  error?: string;
  success?: string;
  preview?: TemplatePreview;
  testMessageId?: string;
}

function parseForm(formData: FormData): { data: TemplateInput } | { error: string } {
  const variablesRaw = String(formData.get("variablesJson") ?? "[]");
  let variables: unknown;
  try {
    variables = JSON.parse(variablesRaw);
  } catch {
    return { error: "变量定义格式不正确" };
  }
  const parsed = templateInputSchema.safeParse({
    slug: String(formData.get("slug") ?? ""),
    name: String(formData.get("name") ?? ""),
    subject: String(formData.get("subject") ?? ""),
    htmlBody: String(formData.get("htmlBody") ?? ""),
    textBody: String(formData.get("textBody") ?? "") || null,
    variables,
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("；"),
    };
  }
  return { data: parsed.data };
}

function buildSampleVariables(input: TemplateInput): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const def of parseVariableDefs(input.variables)) {
    vars[def.name] = def.defaultValue ?? `示例${def.name}`;
  }
  return vars;
}

export async function saveTemplateAction(
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  let user;
  try {
    user = await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  const input = parsed.data;
  const id = String(formData.get("id") ?? "").trim();

  const data = {
    slug: input.slug,
    name: input.name,
    subject: input.subject,
    htmlBody: input.htmlBody,
    textBody: input.textBody ?? null,
    variables: (input.variables ?? []) as Prisma.InputJsonValue,
  };

  let createdId: string | null = null;
  try {
    if (id) {
      await prisma.template.update({ where: { id }, data });
      refresh();
      return { success: "模板已保存" };
    }
    const created = await prisma.template.create({
      data: {
        ...data,
        status: "DRAFT",
        currentVersion: 0,
        createdById: user.userId,
      },
    });
    createdId = created.id;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "P2002") return { error: "模板标识（slug）已存在，请换一个" };
    if (code === "P2025") return { error: "模板不存在或已被删除" };
    return { error: err instanceof Error ? err.message : "保存失败" };
  }
  redirect(`/templates/${createdId}`);
}

export async function previewTemplateAction(
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  try {
    const rendered = renderTemplate(
      {
        subject: parsed.data.subject,
        htmlBody: parsed.data.htmlBody,
        textBody: parsed.data.textBody,
        variables: parsed.data.variables,
      },
      buildSampleVariables(parsed.data),
    );
    return { preview: rendered };
  } catch (err) {
    if (err instanceof TemplateRenderError) return { error: err.message };
    return { error: "预览渲染失败" };
  }
}

export async function testSendTemplateAction(
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const recipient = String(formData.get("testRecipient") ?? "").trim();
  if (!recipient) return { error: "请填写测试收件人邮箱" };
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };
  try {
    const rendered = renderTemplate(
      {
        subject: parsed.data.subject,
        htmlBody: parsed.data.htmlBody,
        textBody: parsed.data.textBody,
        variables: parsed.data.variables,
      },
      buildSampleVariables(parsed.data),
    );
    const message = await sendEmailDirect({
      to: [recipient],
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      metadata: { test: true, source: "template-test-send" },
    });
    return {
      success: "测试邮件已发送成功（SMTP 服务器已接受）",
      testMessageId: message.id,
    };
  } catch (err) {
    if (err instanceof TemplateRenderError) return { error: err.message };
    if (err instanceof EmailServiceError) return { error: err.message };
    return { error: err instanceof Error ? err.message : "测试发送失败" };
  }
}

export async function publishTemplateAction(
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  let user;
  try {
    user = await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const id = String(formData.get("id") ?? "");
  try {
    const template = await prisma.template.findUnique({ where: { id } });
    if (!template) return { error: "模板不存在" };
    const nextVersion = template.currentVersion + 1;
    await prisma.$transaction([
      prisma.templateVersion.create({
        data: {
          templateId: template.id,
          version: nextVersion,
          name: template.name,
          subject: template.subject,
          htmlBody: template.htmlBody,
          textBody: template.textBody,
          variables: template.variables ?? undefined,
          createdById: user.userId,
        },
      }),
      prisma.template.update({
        where: { id },
        data: { status: "PUBLISHED", currentVersion: nextVersion },
      }),
    ]);
    refresh();
    return { success: `已发布为版本 v${nextVersion}` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "发布失败" };
  }
}

export async function unpublishTemplateAction(
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const id = String(formData.get("id") ?? "");
  try {
    await prisma.template.update({ where: { id }, data: { status: "DRAFT" } });
    refresh();
    return { success: "已转为草稿，API 将无法使用该模板发送" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "操作失败" };
  }
}

export async function deleteTemplateAction(
  _prev: TemplateFormState,
  formData: FormData,
): Promise<TemplateFormState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const id = String(formData.get("id") ?? "");
  try {
    await prisma.template.delete({ where: { id } });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "删除失败" };
  }
  redirect("/templates");
}
