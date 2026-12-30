"use server";

import { refresh } from "next/cache";
import { requireWriter } from "@/lib/auth/session";
import { cancelEmail, EmailServiceError, replayFailedEmail, resendEmail } from "@/lib/email/service";

export interface ActionState {
  error?: string;
  success?: string;
}

function toErrorState(err: unknown): ActionState {
  if (err instanceof EmailServiceError) return { error: err.message };
  return { error: err instanceof Error ? err.message : "操作失败，请稍后重试" };
}

export async function cancelMessageAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireWriter();
    const id = String(formData.get("id") ?? "");
    await cancelEmail(id);
    refresh();
    return { success: "已取消发送" };
  } catch (err) {
    return toErrorState(err);
  }
}

export async function resendMessageAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireWriter();
    const id = String(formData.get("id") ?? "");
    await resendEmail(id);
    refresh();
    return { success: "已创建新的发送任务，可在发送记录中查看" };
  } catch (err) {
    return toErrorState(err);
  }
}

export async function replayMessageAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireWriter();
    const id = String(formData.get("id") ?? "");
    await replayFailedEmail(id);
    refresh();
    return { success: "已重新入队" };
  } catch (err) {
    return toErrorState(err);
  }
}
