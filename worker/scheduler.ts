import { prisma } from "@/lib/db";
import { enqueuePendingMessage } from "@/lib/email/service";
import { logger } from "@/lib/logger";

async function processDueScheduledMessages(): Promise<void> {
  const due = await prisma.emailMessage.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: new Date() } },
    orderBy: { scheduledAt: "asc" },
    take: 50,
  });

  for (const message of due) {
    const claimed = await prisma.emailMessage.updateMany({
      where: { id: message.id, status: "SCHEDULED" },
      data: { status: "PENDING" },
    });
    if (claimed.count === 0) continue;
    const enqueued = await enqueuePendingMessage(message.id, message.priority);
    logger.info({ messageId: message.id, enqueued }, "scheduled message processed");
  }
}

export function startScheduler(intervalMs: number): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await processDueScheduledMessages();
    } catch (err) {
      logger.error({ err }, "scheduler run failed");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void run(), intervalMs);
  void run();
  return () => clearInterval(timer);
}
