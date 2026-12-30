"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireWriter } from "@/lib/auth/session";
import { generateApiKey } from "@/lib/crypto";
import { prisma } from "@/lib/db";

export interface ApiKeyState {
  error?: string;
  success?: string;
  createdKey?: { name: string; plaintext: string };
}

const createSchema = z.object({
  name: z.string().trim().min(1, "请输入 Key 名称").max(80, "名称过长"),
  expiresInDays: z.coerce.number().int().min(0).max(3650).optional(),
});

export async function createApiKeyAction(
  _prev: ApiKeyState,
  formData: FormData,
): Promise<ApiKeyState> {
  let userId: string;
  try {
    userId = (await requireWriter()).userId;
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const parsed = createSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    expiresInDays: String(formData.get("expiresInDays") ?? "0"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const { plaintext, prefix, hash } = generateApiKey();
  const days = parsed.data.expiresInDays ?? 0;
  const expiresAt = days > 0 ? new Date(Date.now() + days * 24 * 3600 * 1000) : null;
  try {
    await prisma.apiKey.create({
      data: {
        name: parsed.data.name,
        keyPrefix: prefix,
        keyHash: hash,
        expiresAt,
        createdById: userId,
      },
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "创建失败" };
  }
  refresh();
  return {
    success: "API Key 已创建，请立即复制保存（明文仅展示一次）",
    createdKey: { name: parsed.data.name, plaintext },
  };
}

export async function revokeApiKeyAction(
  _prev: ApiKeyState,
  formData: FormData,
): Promise<ApiKeyState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const id = String(formData.get("id") ?? "");
  try {
    await prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "吊销失败" };
  }
  refresh();
  return { success: "已吊销该 API Key" };
}
