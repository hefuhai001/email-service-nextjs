import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import type { EmailEvent, EmailMessage, Prisma } from "@/lib/generated/prisma/client";
import { logger } from "@/lib/logger";
import { getMailProvider } from "@/lib/mailer";
import { getSmtpConfig } from "@/lib/mailer/config";
import { renderTemplate, stripHtml, TemplateRenderError } from "@/lib/mailer/render";
import { publishEmailSend } from "@/lib/queue/publisher";
import { deleteAttachment, parseStoredAttachments, saveAttachment, type StoredAttachment } from "@/lib/storage";
import {
  MAX_ATTACHMENT_SIZE,
  MAX_TOTAL_ATTACHMENT_SIZE,
  type SendEmailInput,
} from "@/lib/validation/email";
import { recordEmailEvent } from "./events";

export class EmailServiceError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = "EmailServiceError";
    this.status = status;
    this.details = details;
  }
}

export interface SubmitEmailResult {
  message: EmailMessage;
  idempotent: boolean;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

export async function enqueuePendingMessage(messageId: string, priority = 0): Promise<boolean> {
  try {
    await publishEmailSend(messageId, priority);
  } catch (err) {
    logger.warn({ err, messageId }, "failed to publish email job; outbox relay will retry");
    return false;
  }
  const updated = await prisma.emailMessage.updateMany({
    where: { id: messageId, status: "PENDING" },
    data: { status: "QUEUED", queuedAt: new Date() },
  });
  if (updated.count > 0) {
    await recordEmailEvent(messageId, "queued");
  }
  return updated.count > 0;
}

async function replayExisting(
  existing: EmailMessage,
  requestHash: string,
): Promise<SubmitEmailResult> {
  if (existing.requestHash && existing.requestHash !== requestHash) {
    throw new EmailServiceError("Idempotency key was already used with a different request", 409);
  }
  if (existing.status === "PENDING") {
    await enqueuePendingMessage(existing.id, existing.priority);
  }
  const fresh = await prisma.emailMessage.findUniqueOrThrow({ where: { id: existing.id } });
  return { message: fresh, idempotent: true };
}

function decodeBase64Attachment(contentBase64: string, index: number): Buffer {
  const cleaned = contentBase64
    .replace(/^data:[^;]+;base64,/, "")
    .replace(/\s+/g, "");
  if (cleaned.length === 0 || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/-]+={0,2}$/.test(cleaned)) {
    throw new EmailServiceError(`Attachment #${index + 1} is not valid base64`, 400);
  }
  return Buffer.from(cleaned, "base64");
}

export async function submitEmail(
  input: SendEmailInput,
  options: { idempotencyKey?: string | null } = {},
): Promise<SubmitEmailResult> {
  const idempotencyKey = options.idempotencyKey?.trim() || null;
  if (idempotencyKey && idempotencyKey.length > 200) {
    throw new EmailServiceError("Idempotency-Key must be at most 200 characters", 400);
  }
  const requestHash = createHash("sha256").update(stableStringify(input)).digest("hex");

  if (idempotencyKey) {
    const existing = await prisma.emailMessage.findUnique({ where: { idempotencyKey } });
    if (existing) return replayExisting(existing, requestHash);
  }

  const smtp = await getSmtpConfig();
  if (input.from && input.from.toLowerCase() !== smtp.fromEmail.toLowerCase()) {
    throw new EmailServiceError(
      `Sender address must match the configured sender (${smtp.fromEmail})`,
      400,
    );
  }

  let templateId: string | null = null;
  let subject: string;
  let html: string | undefined;
  let text: string | undefined;

  if (input.template) {
    const template = await prisma.template.findUnique({ where: { slug: input.template } });
    if (!template) {
      throw new EmailServiceError(`Template not found: ${input.template}`, 422);
    }
    if (template.status !== "PUBLISHED") {
      throw new EmailServiceError(`Template is not published: ${input.template}`, 422);
    }
    try {
      const rendered = renderTemplate(template, input.variables);
      subject = input.subject ?? rendered.subject;
      html = rendered.html;
      text = rendered.text;
    } catch (err) {
      if (err instanceof TemplateRenderError) {
        throw new EmailServiceError(err.message, 422, {
          missingVariables: err.missingVariables,
        });
      }
      throw err;
    }
    templateId = template.id;
  } else {
    subject = input.subject ?? "";
    html = input.html;
    text = input.text ?? (input.html ? stripHtml(input.html) : undefined);
  }

  const recipients = [
    ...new Set(
      [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])].map((email) => email.toLowerCase()),
    ),
  ];
  const suppressed = await prisma.suppression.findMany({ where: { email: { in: recipients } } });
  if (suppressed.length > 0) {
    throw new EmailServiceError("One or more recipients are suppressed", 422, {
      suppressed: suppressed.map((item) => item.email),
    });
  }

  const messageId = randomUUID();
  const storedAttachments: StoredAttachment[] = [];
  let totalAttachmentSize = 0;
  for (const [index, attachment] of (input.attachments ?? []).entries()) {
    const content = decodeBase64Attachment(attachment.contentBase64, index);
    if (content.length === 0) {
      throw new EmailServiceError(`Attachment ${attachment.filename} is empty`, 400);
    }
    if (content.length > MAX_ATTACHMENT_SIZE) {
      throw new EmailServiceError(`Attachment ${attachment.filename} exceeds 5MB`, 400);
    }
    totalAttachmentSize += content.length;
    if (totalAttachmentSize > MAX_TOTAL_ATTACHMENT_SIZE) {
      throw new EmailServiceError("Total attachment size exceeds 15MB", 400);
    }
    storedAttachments.push(
      await saveAttachment({
        messageId,
        attachmentId: randomUUID(),
        filename: attachment.filename,
        contentType: attachment.contentType || "application/octet-stream",
        content,
      }),
    );
  }

  const now = new Date();
  const scheduledDate = input.scheduledAt ? new Date(input.scheduledAt) : null;
  const isScheduled = scheduledDate !== null && scheduledDate.getTime() > now.getTime();
  const initialStatus = isScheduled ? "SCHEDULED" : "PENDING";

  let message: EmailMessage;
  try {
    message = await prisma.emailMessage.create({
      data: {
        id: messageId,
        idempotencyKey,
        requestHash,
        templateId,
        fromName: smtp.fromName,
        fromEmail: smtp.fromEmail,
        replyTo: input.replyTo ?? smtp.replyTo ?? null,
        to: input.to,
        cc: input.cc && input.cc.length > 0 ? input.cc : undefined,
        bcc: input.bcc && input.bcc.length > 0 ? input.bcc : undefined,
        subject,
        html: html ?? null,
        text: text ?? null,
        variables: input.variables ? (input.variables as Prisma.InputJsonValue) : undefined,
        attachments:
          storedAttachments.length > 0
            ? (storedAttachments as unknown as Prisma.InputJsonValue)
            : undefined,
        status: initialStatus,
        priority: input.priority ?? 0,
        maxAttempts: getEnv().WORKER_MAX_ATTEMPTS,
        scheduledAt: isScheduled ? scheduledDate : null,
        metadata: input.metadata ? (input.metadata as Prisma.InputJsonValue) : undefined,
        events: {
          create: {
            type: isScheduled ? "scheduled" : "created",
            detail: isScheduled
              ? { scheduledAt: scheduledDate.toISOString() }
              : undefined,
          },
        },
      },
    });
  } catch (err) {
    await Promise.all(
      storedAttachments.map((attachment) =>
        deleteAttachment(attachment.storageKey).catch(() => undefined),
      ),
    );
    const code = (err as { code?: string }).code;
    if (code === "P2002" && idempotencyKey) {
      const existing = await prisma.emailMessage.findUnique({ where: { idempotencyKey } });
      if (existing) return replayExisting(existing, requestHash);
    }
    throw err;
  }

  if (!isScheduled) {
    await enqueuePendingMessage(message.id, message.priority);
    message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } });
  }

  return { message, idempotent: false };
}

export interface DirectSendInput {
  to: string[];
  subject: string;
  html?: string;
  text?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Synchronously sends an email through the configured SMTP server and records
 * the result. Used for "test send" flows where the caller needs the real SMTP
 * outcome instead of a queued status.
 */
export async function sendEmailDirect(input: DirectSendInput): Promise<EmailMessage> {
  const smtp = await getSmtpConfig();
  const messageId = randomUUID();
  await prisma.emailMessage.create({
    data: {
      id: messageId,
      fromName: smtp.fromName,
      fromEmail: smtp.fromEmail,
      replyTo: smtp.replyTo ?? null,
      to: input.to,
      subject: input.subject,
      html: input.html ?? null,
      text: input.text ?? null,
      status: "SENDING",
      attempts: 1,
      maxAttempts: 1,
      metadata: input.metadata ? (input.metadata as Prisma.InputJsonValue) : undefined,
      events: { create: { type: "created", detail: { direct: true } } },
    },
  });

  try {
    const { provider } = await getMailProvider();
    const domain = smtp.fromEmail.split("@")[1] || "localhost";
    const result = await provider.send({
      fromName: smtp.fromName,
      fromEmail: smtp.fromEmail,
      replyTo: smtp.replyTo,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      messageId: `<${messageId}@${domain}>`,
    });
    return prisma.emailMessage.update({
      where: { id: messageId },
      data: {
        status: "SENT",
        sentAt: new Date(),
        provider: "smtp",
        providerMessageId: result.providerMessageId,
        lastError: null,
        events: {
          create: {
            type: "sent",
            detail: {
              providerMessageId: result.providerMessageId,
              accepted: result.accepted,
              rejected: result.rejected,
              response: result.response ?? null,
              direct: true,
            } as Prisma.InputJsonValue,
          },
        },
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.emailMessage.update({
      where: { id: messageId },
      data: {
        status: "FAILED",
        failedAt: new Date(),
        lastError: message.slice(0, 2000),
        events: {
          create: {
            type: "failed",
            detail: {
              attempt: 1,
              error: message.slice(0, 2000),
              direct: true,
              retryable: (err as { retryable?: boolean }).retryable,
            } as Prisma.InputJsonValue,
          },
        },
      },
    });
    throw new EmailServiceError(`SMTP 发送失败：${message}`, 502);
  }
}

export async function resendEmail(id: string): Promise<EmailMessage> {
  const original = await prisma.emailMessage.findUnique({ where: { id } });
  if (!original) {
    throw new EmailServiceError("Message not found", 404);
  }
  const messageId = randomUUID();
  const originalMetadata =
    original.metadata && typeof original.metadata === "object" && !Array.isArray(original.metadata)
      ? (original.metadata as Record<string, unknown>)
      : {};
  const created = await prisma.emailMessage.create({
    data: {
      id: messageId,
      templateId: original.templateId,
      fromName: original.fromName,
      fromEmail: original.fromEmail,
      replyTo: original.replyTo,
      to: original.to as Prisma.InputJsonValue,
      cc: original.cc ?? undefined,
      bcc: original.bcc ?? undefined,
      subject: original.subject,
      html: original.html,
      text: original.text,
      variables: original.variables ?? undefined,
      attachments: original.attachments ?? undefined,
      status: "PENDING",
      priority: original.priority,
      maxAttempts: getEnv().WORKER_MAX_ATTEMPTS,
      metadata: { ...originalMetadata, resentFrom: original.id } as Prisma.InputJsonValue,
      events: {
        create: { type: "created", detail: { resentFrom: original.id } },
      },
    },
  });
  await enqueuePendingMessage(created.id, created.priority);
  return prisma.emailMessage.findUniqueOrThrow({ where: { id: created.id } });
}

export async function replayFailedEmail(id: string): Promise<EmailMessage> {
  const existing = await prisma.emailMessage.findUnique({ where: { id } });
  if (!existing) {
    throw new EmailServiceError("Message not found", 404);
  }
  if (existing.status !== "FAILED") {
    throw new EmailServiceError(
      `Only failed messages can be replayed (current status: ${existing.status})`,
      409,
    );
  }
  const updated = await prisma.emailMessage.updateMany({
    where: { id, status: "FAILED" },
    data: { status: "PENDING", attempts: 0, failedAt: null, lastError: null },
  });
  if (updated.count === 0) {
    throw new EmailServiceError("Message state changed, please retry", 409);
  }
  await recordEmailEvent(id, "replayed");
  await enqueuePendingMessage(id, existing.priority);
  return prisma.emailMessage.findUniqueOrThrow({ where: { id } });
}

export async function cancelEmail(id: string): Promise<EmailMessage> {
  const existing = await prisma.emailMessage.findUnique({ where: { id } });
  if (!existing) {
    throw new EmailServiceError("Message not found", 404);
  }
  const cancellable = ["SCHEDULED", "PENDING", "QUEUED"];
  if (!cancellable.includes(existing.status)) {
    throw new EmailServiceError(`Message cannot be cancelled in status ${existing.status}`, 409);
  }
  const updated = await prisma.emailMessage.updateMany({
    where: { id, status: { in: ["SCHEDULED", "PENDING", "QUEUED"] } },
    data: { status: "CANCELLED" },
  });
  if (updated.count === 0) {
    throw new EmailServiceError("Message is already being processed", 409);
  }
  await recordEmailEvent(id, "cancelled");
  return prisma.emailMessage.findUniqueOrThrow({ where: { id } });
}

export interface SerializedEmailMessage {
  id: string;
  status: string;
  fromName: string | null;
  fromEmail: string;
  replyTo: string | null;
  to: unknown;
  cc: unknown;
  bcc: unknown;
  subject: string;
  html: string | null;
  text: string | null;
  variables: unknown;
  templateId: string | null;
  attachments: Array<{ id: string; filename: string; contentType: string; size: number }>;
  priority: number;
  attempts: number;
  maxAttempts: number;
  scheduledAt: Date | null;
  queuedAt: Date | null;
  sentAt: Date | null;
  deliveredAt: Date | null;
  failedAt: Date | null;
  lastError: string | null;
  provider: string | null;
  providerMessageId: string | null;
  metadata: unknown;
  idempotencyKey: string | null;
  createdAt: Date;
  updatedAt: Date;
  events?: Array<{ id: string; type: string; detail: unknown; createdAt: Date }>;
}

export function serializeMessage(
  message: EmailMessage,
  events?: EmailEvent[],
): SerializedEmailMessage {
  return {
    id: message.id,
    status: message.status,
    fromName: message.fromName,
    fromEmail: message.fromEmail,
    replyTo: message.replyTo,
    to: message.to,
    cc: message.cc ?? [],
    bcc: message.bcc ?? [],
    subject: message.subject,
    html: message.html,
    text: message.text,
    variables: message.variables ?? null,
    templateId: message.templateId,
    attachments: parseStoredAttachments(message.attachments).map(
      ({ id, filename, contentType, size }) => ({ id, filename, contentType, size }),
    ),
    priority: message.priority,
    attempts: message.attempts,
    maxAttempts: message.maxAttempts,
    scheduledAt: message.scheduledAt,
    queuedAt: message.queuedAt,
    sentAt: message.sentAt,
    deliveredAt: message.deliveredAt,
    failedAt: message.failedAt,
    lastError: message.lastError,
    provider: message.provider,
    providerMessageId: message.providerMessageId,
    metadata: message.metadata ?? null,
    idempotencyKey: message.idempotencyKey,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    ...(events
      ? {
          events: events.map((event) => ({
            id: event.id,
            type: event.type,
            detail: event.detail ?? null,
            createdAt: event.createdAt,
          })),
        }
      : {}),
  };
}
