import { prisma } from "@/lib/db";
import { enqueuePendingMessage } from "@/lib/email/service";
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

export function startRelay(intervalMs: number): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await sweepPendingMessages();
    } catch (err) {
      logger.error({ err }, "outbox relay run failed");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void run(), intervalMs);
  return () => clearInterval(timer);
}
