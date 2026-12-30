import "dotenv/config";
import { randomUUID } from "node:crypto";
import { SMTPServer } from "smtp-server";
import { prisma } from "@/lib/db";
import { replayFailedEmail } from "@/lib/email/service";
import { getQueue } from "@/lib/queue/client";
import { publishEmailSend } from "@/lib/queue/publisher";
import { QUEUES } from "@/lib/queue/topology";

const FAILING_SMTP_PORT = 2526;

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await sleep(250);
  }
}

function startFailingSmtpServer(): Promise<SMTPServer> {
  return new Promise((resolve, reject) => {
    const server = new SMTPServer({
      authOptional: true,
      disabledCommands: ["STARTTLS"],
      logger: false,
      onData(_stream, _session, callback) {
        const error = new Error("Temporary SMTP failure for retry test") as Error & {
          responseCode: number;
        };
        error.responseCode = 451;
        callback(error);
      },
    });
    server.on("error", reject);
    server.listen(FAILING_SMTP_PORT, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  const marker = randomUUID().slice(0, 8);
  const originalSmtp = await prisma.smtpSetting.findUniqueOrThrow({ where: { id: 1 } });
  const failingServer = await startFailingSmtpServer();
  const queue = getQueue();
  await queue.connect();

  try {
    await prisma.smtpSetting.update({
      where: { id: 1 },
      data: {
        host: "127.0.0.1",
        port: FAILING_SMTP_PORT,
        security: "NONE",
        username: "",
        passwordEnc: "",
      },
    });

    // 1. Retryable failure: maxAttempts=2 -> one retry (5s tier) -> FAILED + DLQ
    const retryMessageId = randomUUID();
    await prisma.emailMessage.create({
      data: {
        id: retryMessageId,
        fromName: originalSmtp.fromName,
        fromEmail: originalSmtp.fromEmail,
        to: ["retry-recipient@example.com"],
        subject: `Retry test ${marker}`,
        text: "should fail twice",
        status: "PENDING",
        attempts: 0,
        maxAttempts: 2,
        events: { create: { type: "created" } },
      },
    });
    await publishEmailSend(retryMessageId, 0);

    const failed = await waitFor(
      async () => {
        const msg = await prisma.emailMessage.findUnique({
          where: { id: retryMessageId },
          include: { events: { orderBy: { createdAt: "asc" } } },
        });
        return msg?.status === "FAILED" ? msg : null;
      },
      30_000,
      "message to fail after retry",
    );
    assert(failed.attempts === 2, `expected 2 attempts, got ${failed.attempts}`);
    const eventTypes = failed.events.map((event) => event.type);
    assert(eventTypes.includes("retry"), `expected retry event, got ${eventTypes.join(",")}`);
    assert(eventTypes.includes("failed"), "expected failed event");
    assert(failed.lastError?.includes("Temporary SMTP failure"), `unexpected lastError: ${failed.lastError}`);
    console.log("[retry] retry + permanent failure verified", { attempts: failed.attempts, eventTypes });

    const statsAfterFailure = await queue.queueStats();
    const deadAfterFailure = statsAfterFailure.find((s) => s.queue === QUEUES.dead);
    assert(deadAfterFailure && deadAfterFailure.messages >= 1, "expected message in dead-letter queue");
    console.log("[retry] dead-letter queue verified", { messages: deadAfterFailure.messages });

    // 2. Restore SMTP and replay the failed message -> should now be delivered
    await prisma.smtpSetting.update({
      where: { id: 1 },
      data: {
        host: originalSmtp.host,
        port: originalSmtp.port,
        security: originalSmtp.security,
        username: originalSmtp.username,
        passwordEnc: originalSmtp.passwordEnc,
        fromName: originalSmtp.fromName,
        fromEmail: originalSmtp.fromEmail,
        replyTo: originalSmtp.replyTo,
      },
    });
    await sleep(500);
    await replayFailedEmail(retryMessageId);
    const replayed = await waitFor(
      async () => {
        const msg = await prisma.emailMessage.findUnique({
          where: { id: retryMessageId },
          include: { events: { orderBy: { createdAt: "asc" } } },
        });
        return msg?.status === "SENT" ? msg : null;
      },
      20_000,
      "replayed message to be sent",
    );
    assert(replayed.events.some((event) => event.type === "replayed"), "replayed event recorded");
    console.log("[retry] dead-letter replay verified");

    // 3. Suppressed recipient is rejected without sending
    const suppressedEmail = `suppressed-${marker}@example.com`;
    await prisma.suppression.create({
      data: { email: suppressedEmail, reason: "MANUAL", note: "retry e2e test" },
    });
    const suppressedMessageId = randomUUID();
    await prisma.emailMessage.create({
      data: {
        id: suppressedMessageId,
        fromName: originalSmtp.fromName,
        fromEmail: originalSmtp.fromEmail,
        to: [suppressedEmail],
        subject: `Suppressed ${marker}`,
        text: "should not be sent",
        status: "PENDING",
        maxAttempts: 3,
        events: { create: { type: "created" } },
      },
    });
    await publishEmailSend(suppressedMessageId, 0);
    const suppressedFailed = await waitFor(
      async () => {
        const msg = await prisma.emailMessage.findUnique({ where: { id: suppressedMessageId } });
        return msg?.status === "FAILED" ? msg : null;
      },
      15_000,
      "suppressed message to fail",
    );
    assert(
      suppressedFailed.lastError?.toLowerCase().includes("suppressed"),
      `unexpected lastError: ${suppressedFailed.lastError}`,
    );
    await prisma.suppression.delete({ where: { email: suppressedEmail } });
    console.log("[retry] suppression check verified");

    console.log("[retry] ALL PASSED");
  } finally {
    await prisma.smtpSetting
      .update({
        where: { id: 1 },
        data: {
          host: originalSmtp.host,
          port: originalSmtp.port,
          security: originalSmtp.security,
          username: originalSmtp.username,
          passwordEnc: originalSmtp.passwordEnc,
          fromName: originalSmtp.fromName,
          fromEmail: originalSmtp.fromEmail,
          replyTo: originalSmtp.replyTo,
        },
      })
      .catch(() => undefined);
    await new Promise<void>((resolve) => failingServer.close(() => resolve()));
    await queue.close();
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[retry] FAILED", err);
  process.exit(1);
});
