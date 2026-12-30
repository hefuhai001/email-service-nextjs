import type { Channel } from "amqplib";

export const EXCHANGES = {
  email: "email.exchange",
  retry: "email.retry.exchange",
  dead: "email.dead.exchange",
} as const;

export const QUEUES = {
  send: "email.send.q",
  webhook: "email.webhook.q",
  retry5s: "email.retry.5s.q",
  retry30s: "email.retry.30s.q",
  retry5m: "email.retry.5m.q",
  dead: "email.dlq",
} as const;

export const ROUTING_KEYS = {
  send: "email.send",
  webhook: "email.webhook",
  retry5s: "retry.5s",
  retry30s: "retry.30s",
  retry5m: "retry.5m",
  dead: "email.dead",
} as const;

export const RETRY_TIERS = [
  { attempt: 1, queue: QUEUES.retry5s, routingKey: ROUTING_KEYS.retry5s, ttl: 5_000 },
  { attempt: 2, queue: QUEUES.retry30s, routingKey: ROUTING_KEYS.retry30s, ttl: 30_000 },
  { attempt: 3, queue: QUEUES.retry5m, routingKey: ROUTING_KEYS.retry5m, ttl: 300_000 },
] as const;

export const DEAD_LETTER_EXCHANGE = EXCHANGES.dead;
export const DEAD_LETTER_ROUTING_KEY = ROUTING_KEYS.dead;

export function retryTierForAttempt(attempt: number) {
  if (attempt <= 1) return RETRY_TIERS[0];
  if (attempt === 2) return RETRY_TIERS[1];
  return RETRY_TIERS[2];
}

export async function assertTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(EXCHANGES.email, "direct", { durable: true });
  await channel.assertExchange(EXCHANGES.retry, "direct", { durable: true });
  await channel.assertExchange(EXCHANGES.dead, "direct", { durable: true });

  await channel.assertQueue(QUEUES.send, {
    durable: true,
    arguments: {
      "x-dead-letter-exchange": DEAD_LETTER_EXCHANGE,
      "x-dead-letter-routing-key": DEAD_LETTER_ROUTING_KEY,
      "x-max-priority": 5,
    },
  });
  await channel.bindQueue(QUEUES.send, EXCHANGES.email, ROUTING_KEYS.send);

  await channel.assertQueue(QUEUES.webhook, {
    durable: true,
    arguments: {
      "x-dead-letter-exchange": DEAD_LETTER_EXCHANGE,
      "x-dead-letter-routing-key": DEAD_LETTER_ROUTING_KEY,
    },
  });
  await channel.bindQueue(QUEUES.webhook, EXCHANGES.email, ROUTING_KEYS.webhook);

  for (const tier of RETRY_TIERS) {
    await channel.assertQueue(tier.queue, {
      durable: true,
      arguments: {
        "x-message-ttl": tier.ttl,
        "x-dead-letter-exchange": EXCHANGES.email,
        "x-dead-letter-routing-key": ROUTING_KEYS.send,
      },
    });
    await channel.bindQueue(tier.queue, EXCHANGES.retry, tier.routingKey);
  }

  await channel.assertQueue(QUEUES.dead, { durable: true });
  await channel.bindQueue(QUEUES.dead, EXCHANGES.dead, DEAD_LETTER_ROUTING_KEY);
}
