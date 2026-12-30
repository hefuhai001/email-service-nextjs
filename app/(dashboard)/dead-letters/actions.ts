"use server";

import { refresh } from "next/cache";
import { requireWriter } from "@/lib/auth/session";
import { EmailServiceError, replayFailedEmail } from "@/lib/email/service";
import { getQueue } from "@/lib/queue/client";
import { QUEUES } from "@/lib/queue/topology";

export interface DeadLetterState {
  error?: string;
  success?: string;
}

export async function replayDeadLetterAction(
  _prev: DeadLetterState,
  formData: FormData,
): Promise<DeadLetterState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  const id = String(formData.get("id") ?? "");
  try {
    await replayFailedEmail(id);
    refresh();
    return { success: "已重新入队，正在重新发送" };
  } catch (err) {
    if (err instanceof EmailServiceError) return { error: err.message };
    return { error: err instanceof Error ? err.message : "重放失败" };
  }
}

export async function purgeDlqAction(): Promise<DeadLetterState> {
  try {
    await requireWriter();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "无权限" };
  }
  try {
    const count = await getQueue().purgeQueue(QUEUES.dead);
    refresh();
    return { success: `已清空死信队列（清除 ${count} 条消息）` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "清空失败" };
  }
}
