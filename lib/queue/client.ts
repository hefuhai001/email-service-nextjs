import { getEnv } from "@/lib/env";
import { QueueManager } from "./manager";

const globalForQueue = globalThis as unknown as { queueManager?: QueueManager };

export function getQueue(): QueueManager {
  if (!globalForQueue.queueManager) {
    globalForQueue.queueManager = new QueueManager(getEnv().RABBITMQ_URL);
  }
  return globalForQueue.queueManager;
}
