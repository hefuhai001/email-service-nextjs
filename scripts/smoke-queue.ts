import "dotenv/config";
import { getQueue } from "@/lib/queue/client";
import { publishDead, publishEmailSend, publishRetry } from "@/lib/queue/publisher";
import { QUEUES } from "@/lib/queue/topology";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs: number, label: string) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await sleep(100);
  }
}

async function main() {
  const queue = getQueue();
  await queue.connect();
  console.log("[smoke] connected");

  const seen = new Map<string, number>();

  await queue.consume({
    queue: QUEUES.send,
    prefetch: 1,
    handler: async (msg) => {
      const payload = JSON.parse(msg.content.toString()) as { messageId: string };
      const count = (seen.get(payload.messageId) ?? 0) + 1;
      seen.set(payload.messageId, count);
      console.log(`[smoke] received ${payload.messageId} (delivery #${count})`);
      if (payload.messageId === "smoke-retry" && count === 1) {
        await publishRetry(payload.messageId, 1);
        console.log("[smoke] scheduled retry after 5s");
      }
      return "ack";
    },
  });

  await publishEmailSend("smoke-ok");
  await publishEmailSend("smoke-retry");
  await publishDead("smoke-dead");

  await waitFor(() => seen.get("smoke-ok") === 1, 5_000, "smoke-ok delivery");
  await waitFor(() => seen.get("smoke-retry") === 2, 15_000, "smoke-retry second delivery");

  const stats = await queue.queueStats();
  const dead = stats.find((s) => s.queue === QUEUES.dead);
  console.log("[smoke] queue stats:", JSON.stringify(stats));
  if (!dead || dead.messages < 1) throw new Error("Expected a message in the dead-letter queue");

  await queue.consume({
    queue: QUEUES.dead,
    prefetch: 5,
    handler: async (msg) => {
      console.log(`[smoke] drained dead message ${msg.properties.messageId ?? ""}`);
      return "ack";
    },
  });
  await sleep(500);

  console.log("[smoke] OK");
  await queue.close();
}

main().catch(async (err) => {
  console.error("[smoke] FAILED", err);
  try {
    await getQueue().close();
  } catch {
    // ignore
  }
  process.exit(1);
});
