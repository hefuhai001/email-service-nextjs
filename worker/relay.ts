import { prisma } from "@/lib/db";
import { enqueuePendingMessage } from "@/lib/email/service";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

const STALE_MS = 30_000;

async function sweepPendingMessages(): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_MS);
  const pending = await prisma.emailMessage.findMany({
    where: { status: "PENDING", updatedAt: { lt: cutoff } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  for (const message of pending) {
    const enqueued = await enqueuePendingMessage(message.id, message.priority);
    if (enqueued) {
      logger.info({ messageId: message.id }, "outbox relay enqueued pending message");
    }
  }
}

/**
 * Reclaims messages stuck in SENDING because a worker crashed mid-send.
 * The send outcome of the dead worker is unknown, so a redelivered message may
 * duplicate; the timeout stays generous (default 5 minutes) to keep that rare.
 */
async function sweepStaleSendingMessages(): Promise<void> {
  const cutoff = new Date(Date.now() - getEnv().WORKER_SENDING_TIMEOUT_MS);
  const stale = await prisma.emailMessage.findMany({
    where: { status: "SENDING", updatedAt: { lt: cutoff } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  for (const message of stale) {
    const claimed = await prisma.emailMessage.updateMany({
      where: { id: message.id, status: "SENDING", updatedAt: { lt: cutoff } },
      data: { status: "PENDING" },
    });
    if (claimed.count === 0) continue;
    await prisma.emailEvent.create({
      data: {
        messageId: message.id,
        type: "requeued",
        detail: { reason: "sending-timeout", attempts: message.attempts },
      },
    });
    await enqueuePendingMessage(message.id, message.priority);
    logger.info({ messageId: message.id }, "reclaimed stale sending message");
  }
}

export function startRelay(intervalMs: number): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await sweepPendingMessages();
      await sweepStaleSendingMessages();
    } catch (err) {
      logger.error({ err }, "outbox relay run failed");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void run(), intervalMs);
  return () => clearInterval(timer);
}
