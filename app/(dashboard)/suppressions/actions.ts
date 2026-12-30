"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireWriter } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

export interface SuppressionState {
  error?: string;
  success?: string;
}

const addSchema = z.object({
  email: z.email("邮箱格式不正确").transform((value) => value.toLowerCase()),
  reason: z.enum(["BOUNCE", "COMPLAINT", "MANUAL"]),
  note: z.string().trim().max(200).optional(),
});

export async function addSuppressionAction(
  _prev: SuppressionState,
  formData: FormData,
): Promise<SuppressionState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const parsed = addSchema.safeParse({
    email: String(formData.get("email") ?? "").trim(),
    reason: String(formData.get("reason") ?? "MANUAL"),
    note: String(formData.get("note") ?? "").trim() || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    await prisma.suppression.upsert({
      where: { email: parsed.data.email },
      create: {
        email: parsed.data.email,
        reason: parsed.data.reason,
        note: parsed.data.note ?? null,
      },
      update: {
        reason: parsed.data.reason,
        note: parsed.data.note ?? null,
      },
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "添加失败" };
  }
  refresh();
  return { success: `已加入抑制名单：${parsed.data.email}` };
}

export async function deleteSuppressionAction(
  _prev: SuppressionState,
  formData: FormData,
): Promise<SuppressionState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const id = String(formData.get("id") ?? "");
  try {
    await prisma.suppression.delete({ where: { id } });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "删除失败" };
  }
  refresh();
  return { success: "已移出抑制名单" };
}
