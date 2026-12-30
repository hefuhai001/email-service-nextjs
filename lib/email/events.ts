import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { logger } from "@/lib/logger";

export async function recordEmailEvent(
  messageId: string,
  type: string,
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    await prisma.emailEvent.create({
      data: {
        messageId,
        type,
        detail: detail ? (detail as Prisma.InputJsonValue) : undefined,
      },
    });
  } catch (err) {
    logger.warn({ err, messageId, type }, "failed to record email event");
  }
}
