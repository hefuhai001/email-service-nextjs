import { getQueue } from "./client";
import { EXCHANGES, retryTierForAttempt, ROUTING_KEYS } from "./topology";

export interface EmailSendPayload {
  messageId: string;
}

export interface EmailWebhookPayload {
  messageId: string;
  event: string;
  detail?: Record<string, unknown>;
}

function clampPriority(priority: number): number {
  if (!Number.isFinite(priority)) return 0;
  return Math.max(0, Math.min(5, Math.trunc(priority)));
}

export async function publishEmailSend(messageId: string, priority = 0): Promise<void> {
  const payload: EmailSendPayload = { messageId };
  await getQueue().publish(EXCHANGES.email, ROUTING_KEYS.send, payload, {
    messageId,
    priority: clampPriority(priority),
  });
}

export async function publishRetry(messageId: string, attempt: number, priority = 0): Promise<void> {
  const tier = retryTierForAttempt(attempt);
  const payload: EmailSendPayload = { messageId };
  await getQueue().publish(EXCHANGES.retry, tier.routingKey, payload, {
    messageId,
    priority: clampPriority(priority),
  });
}

export async function publishDead(messageId: string, priority = 0): Promise<void> {
  const payload: EmailSendPayload = { messageId };
  await getQueue().publish(EXCHANGES.dead, ROUTING_KEYS.dead, payload, {
    messageId,
    priority: clampPriority(priority),
  });
}

export async function publishWebhookEvent(
  messageId: string,
  event: string,
  detail?: Record<string, unknown>,
): Promise<void> {
  const payload: EmailWebhookPayload = { messageId, event, detail };
  await getQueue().publish(EXCHANGES.email, ROUTING_KEYS.webhook, payload, { messageId });
}
