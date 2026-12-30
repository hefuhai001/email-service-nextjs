import type { ConsumeMessage } from "amqplib";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import type { Prisma } from "@/lib/generated/prisma/client";
import { logger } from "@/lib/logger";
import { getMailProvider } from "@/lib/mailer";
import { MailError, type OutgoingAttachment } from "@/lib/mailer/provider";
import { getQueue } from "@/lib/queue/client";
import type { ConsumerOutcome } from "@/lib/queue/manager";
import { publishDead, publishRetry } from "@/lib/queue/publisher";
import { QUEUES } from "@/lib/queue/topology";
import { parseStoredAttachments, readAttachment } from "@/lib/storage";

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

async function markFailed(
  messageId: string,
  error: string,
  attempts: number,
  extra?: Record<string, unknown>,
): Promise<void> {
  const trimmed = error.slice(0, 2000);
  await prisma.$transaction([
    prisma.emailMessage.update({
      where: { id: messageId },
      data: { status: "FAILED", failedAt: new Date(), lastError: trimmed },
    }),
    prisma.emailEvent.create({
      data: {
        messageId,
        type: "failed",
        detail: { attempt: attempts, error: trimmed, ...(extra ?? {}) } as Prisma.InputJsonValue,
      },
    }),
  ]);
}

async function safePublishDead(messageId: string, priority: number): Promise<boolean> {
  try {
    await publishDead(messageId, priority);
    return true;
  } catch (err) {
    logger.error({ err, messageId }, "failed to publish to dead-letter exchange");
    return false;
  }
}

export async function handleSendMessage(msg: ConsumeMessage): Promise<ConsumerOutcome> {
  let payload: { messageId?: unknown };
  try {
    payload = JSON.parse(msg.content.toString()) as { messageId?: unknown };
  } catch {
    logger.warn("invalid send job payload, dropping");
    return "ack";
  }
  const messageId = typeof payload.messageId === "string" ? payload.messageId : null;
  if (!messageId) {
    logger.warn("send job missing messageId, dropping");
    return "ack";
  }

  const existing = await prisma.emailMessage.findUnique({ where: { id: messageId } });
  if (!existing) {
    logger.warn({ messageId }, "message not found, skipping");
    return "ack";
  }

  const claim = await prisma.emailMessage.updateMany({
    where: { id: messageId, status: { in: ["PENDING", "QUEUED"] } },
    data: {
      status: "SENDING",
      attempts: { increment: 1 },
      queuedAt: existing.queuedAt ?? new Date(),
    },
  });
  if (claim.count === 0) {
    logger.info({ messageId, status: existing.status }, "message already handled or in progress, skipping");
    return "ack";
  }

  const attempts = existing.attempts + 1;
  const priority = existing.priority;
  const log = logger.child({ messageId, attempt: attempts });

  const recipients = [
    ...new Set(
      [
        ...asStringArray(existing.to),
        ...asStringArray(existing.cc),
        ...asStringArray(existing.bcc),
      ].map((email) => email.toLowerCase()),
    ),
  ];
  const suppressed = await prisma.suppression.findMany({ where: { email: { in: recipients } } });
  if (suppressed.length > 0) {
    const error = `Recipient suppressed: ${suppressed.map((item) => item.email).join(", ")}`;
    log.info({ suppressed: suppressed.map((item) => item.email) }, "skipping suppressed recipient");
    await markFailed(messageId, error, attempts);
    const dead = await safePublishDead(messageId, priority);
    return dead ? "ack" : "reject";
  }

  let attachments: OutgoingAttachment[] = [];
  try {
    attachments = await Promise.all(
      parseStoredAttachments(existing.attachments).map(async (attachment) => ({
        filename: attachment.filename,
        contentType: attachment.contentType,
        content: await readAttachment(attachment.storageKey),
      })),
    );
  } catch (err) {
    const error = `Attachment error: ${err instanceof Error ? err.message : String(err)}`;
    log.error({ err }, "failed to load attachments");
    await markFailed(messageId, error, attempts, { retryable: false });
    const dead = await safePublishDead(messageId, priority);
    return dead ? "ack" : "reject";
  }

  try {
    const { provider, config } = await getMailProvider();
    const domain = existing.fromEmail.split("@")[1] || "localhost";
    const result = await provider.send({
      fromName: existing.fromName ?? config.fromName,
      fromEmail: existing.fromEmail,
      replyTo: existing.replyTo,
      to: asStringArray(existing.to),
      cc: asStringArray(existing.cc),
      bcc: asStringArray(existing.bcc),
      subject: existing.subject,
      html: existing.html ?? undefined,
      text: existing.text ?? undefined,
      attachments: attachments.length > 0 ? attachments : undefined,
      messageId: `<${existing.id}@${domain}>`,
    });

    await prisma.$transaction([
      prisma.emailMessage.update({
        where: { id: messageId },
        data: {
          status: "SENT",
          sentAt: new Date(),
          provider: "smtp",
          providerMessageId: result.providerMessageId,
          lastError: null,
        },
      }),
      prisma.emailEvent.create({
        data: {
          messageId,
          type: "sent",
          detail: {
            providerMessageId: result.providerMessageId,
            accepted: result.accepted,
            rejected: result.rejected,
            response: result.response ?? null,
          } as Prisma.InputJsonValue,
        },
      }),
    ]);
    log.info({ providerMessageId: result.providerMessageId }, "email sent");
    return "ack";
  } catch (err) {
    const mailError =
      err instanceof MailError
        ? err
        : new MailError(err instanceof Error ? err.message : String(err), {
            retryable: true,
            cause: err,
          });
    const errorMessage = mailError.message.slice(0, 2000);
    log.warn(
      {
        err: mailError,
        retryable: mailError.retryable,
        attempts,
        maxAttempts: existing.maxAttempts,
      },
      "email send failed",
    );

    if (mailError.retryable && attempts < existing.maxAttempts) {
      await prisma.$transaction([
        prisma.emailMessage.update({
          where: { id: messageId },
          data: { status: "QUEUED", lastError: errorMessage },
        }),
        prisma.emailEvent.create({
          data: {
            messageId,
            type: "retry",
            detail: {
              attempt: attempts,
              error: errorMessage,
              code: mailError.code ?? null,
            } as Prisma.InputJsonValue,
          },
        }),
      ]);
      try {
        await publishRetry(messageId, attempts, priority);
      } catch (publishErr) {
        log.error({ err: publishErr }, "failed to publish retry job; requeueing original message");
        return "requeue";
      }
      return "ack";
    }

    await markFailed(messageId, errorMessage, attempts, {
      retryable: mailError.retryable,
      code: mailError.code ?? null,
    });
    const dead = await safePublishDead(messageId, priority);
    return dead ? "ack" : "reject";
  }
}

export async function registerSendConsumer(): Promise<void> {
  const env = getEnv();
  await getQueue().consume({
    queue: QUEUES.send,
    prefetch: env.WORKER_PREFETCH,
    handler: handleSendMessage,
  });
}
