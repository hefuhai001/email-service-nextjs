import type { ConsumeMessage } from "amqplib";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { logger } from "@/lib/logger";
import { getQueue } from "@/lib/queue/client";
import type { ConsumerOutcome } from "@/lib/queue/manager";
import { QUEUES } from "@/lib/queue/topology";

interface WebhookPayload {
  messageId?: unknown;
  event?: unknown;
  detail?: unknown;
}

function extractEmails(detail: unknown): string[] {
  if (!detail || typeof detail !== "object") return [];
  const obj = detail as Record<string, unknown>;
  const result: string[] = [];
  for (const key of ["email", "recipient", "to"]) {
    const value = obj[key];
    if (typeof value === "string") result.push(value.toLowerCase());
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string") result.push(item.toLowerCase());
      }
    }
  }
  return [...new Set(result)];
}

export async function handleWebhookMessage(msg: ConsumeMessage): Promise<ConsumerOutcome> {
  let payload: WebhookPayload;
  try {
    payload = JSON.parse(msg.content.toString()) as WebhookPayload;
  } catch {
    logger.warn("invalid webhook job payload, dropping");
    return "ack";
  }

  const messageId = typeof payload.messageId === "string" ? payload.messageId : null;
  const event = typeof payload.event === "string" ? payload.event.toLowerCase() : null;
  if (!messageId || !event) {
    logger.warn("webhook job missing messageId or event, dropping");
    return "ack";
  }

  const message = await prisma.emailMessage.findUnique({ where: { id: messageId } });
  if (!message) {
    logger.warn({ messageId, event }, "webhook for unknown message, skipping");
    return "ack";
  }

  const detail = (payload.detail ?? {}) as Record<string, unknown>;
  const log = logger.child({ messageId, event });

  if (event === "delivered") {
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.emailMessage.updateMany({
        where: { id: messageId, status: { in: ["SENT", "DELIVERED"] } },
        data: { status: "DELIVERED", deliveredAt: new Date() },
      });
      if (result.count > 0) {
        await tx.emailEvent.create({
          data: { messageId, type: "delivered", detail: detail as Prisma.InputJsonValue },
        });
      }
      return result.count;
    });
    log.info({ updated }, "processed delivery receipt");
    return "ack";
  }

  if (event === "bounced") {
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.emailMessage.updateMany({
        where: { id: messageId, status: { in: ["SENT", "DELIVERED", "BOUNCED"] } },
        data: { status: "BOUNCED" },
      });
      await tx.emailEvent.create({
        data: { messageId, type: "bounced", detail: detail as Prisma.InputJsonValue },
      });
      return result.count;
    });
    const emails = extractEmails(detail);
    for (const email of emails) {
      await prisma.suppression.upsert({
        where: { email },
        update: {},
        create: { email, reason: "BOUNCE", note: "Added from bounce webhook" },
      });
    }
    log.info({ updated, suppressed: emails }, "processed bounce receipt");
    return "ack";
  }

  if (event === "complained" || event === "complaint") {
    await prisma.emailEvent.create({
      data: { messageId, type: "complained", detail: detail as Prisma.InputJsonValue },
    });
    const emails = extractEmails(detail);
    for (const email of emails) {
      await prisma.suppression.upsert({
        where: { email },
        update: {},
        create: { email, reason: "COMPLAINT", note: "Added from complaint webhook" },
      });
    }
    log.info({ suppressed: emails }, "processed complaint receipt");
    return "ack";
  }

  await prisma.emailEvent.create({
    data: {
      messageId,
      type: event,
      detail: detail as Prisma.InputJsonValue,
    },
  });
  log.info("recorded generic webhook event");
  return "ack";
}

export async function registerWebhookConsumer(): Promise<void> {
  await getQueue().consume({
    queue: QUEUES.webhook,
    prefetch: 10,
    handler: handleWebhookMessage,
  });
}
