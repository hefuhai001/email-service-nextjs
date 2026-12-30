import "dotenv/config";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { closeMailProvider } from "@/lib/mailer";
import { getQueue } from "@/lib/queue/client";
import { registerSendConsumer } from "./consumers/send";
import { registerWebhookConsumer } from "./consumers/webhook";
import { startRelay } from "./relay";
import { startScheduler } from "./scheduler";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const env = getEnv();
  const queue = getQueue();
  logger.info("starting worker");

  while (!queue.isConnected) {
    try {
      await queue.connect();
    } catch {
      await sleep(2_000);
    }
  }

  await registerSendConsumer();
  await registerWebhookConsumer();

  const stopScheduler = startScheduler(env.SCHEDULER_INTERVAL_MS);
  const stopRelay = startRelay(env.OUTBOX_SWEEP_INTERVAL_MS);
  logger.info(
    { prefetch: env.WORKER_PREFETCH, maxAttempts: env.WORKER_MAX_ATTEMPTS },
    "worker ready",
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down worker");
    stopScheduler();
    stopRelay();
    await queue.close();
    closeMailProvider();
    await prisma.$disconnect();
    logger.info("worker stopped");
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error({ err }, "worker failed to start");
  process.exit(1);
});
