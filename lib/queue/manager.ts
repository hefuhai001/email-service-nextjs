import {
  connect,
  type Channel,
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
} from "amqplib";
import { logger } from "@/lib/logger";
import { assertTopology, QUEUES } from "./topology";

export type ConsumerOutcome = "ack" | "requeue" | "reject";
export type ConsumerHandler = (msg: ConsumeMessage) => Promise<ConsumerOutcome>;

export interface ConsumerDefinition {
  queue: string;
  handler: ConsumerHandler;
  prefetch?: number;
}

export interface PublishOptions {
  priority?: number;
  messageId?: string;
  headers?: Record<string, unknown>;
}

export interface QueueStat {
  queue: string;
  messages: number;
  consumers: number;
}

export class QueueUnavailableError extends Error {
  constructor(message = "RabbitMQ is unavailable") {
    super(message);
    this.name = "QueueUnavailableError";
  }
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export class QueueManager {
  private connection: ChannelModel | null = null;
  private publishChannel: ConfirmChannel | null = null;
  private consumerChannels = new Map<string, Channel>();
  private consumers = new Map<string, ConsumerDefinition>();
  private inFlight = new Set<Promise<void>>();
  private connecting: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private closed = false;

  constructor(private readonly url: string) {}

  get isConnected(): boolean {
    return this.connection !== null && this.publishChannel !== null;
  }

  async connect(): Promise<void> {
    if (this.isConnected) return;
    if (this.closed) throw new QueueUnavailableError("Queue manager is closed");
    if (!this.connecting) {
      this.connecting = this.doConnect().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  private async doConnect(): Promise<void> {
    let connection: ChannelModel | null = null;
    try {
      connection = await connect(this.url);
      connection.on("error", (err) => logger.error({ err }, "rabbitmq connection error"));
      connection.on("close", () => {
        if (this.closed) return;
        if (this.connection === connection) {
          logger.warn("rabbitmq connection closed");
          this.handleDisconnect();
        }
      });

      const publishChannel = await connection.createConfirmChannel();
      publishChannel.on("error", (err) => logger.error({ err }, "rabbitmq publish channel error"));
      await assertTopology(publishChannel);

      this.connection = connection;
      this.publishChannel = publishChannel;
      this.reconnectAttempts = 0;
      logger.info("rabbitmq connected");

      for (const def of this.consumers.values()) {
        await this.startConsumer(def);
      }
    } catch (err) {
      if (connection) {
        try {
          await connection.close();
        } catch {
          // ignore close errors on failed connection
        }
      }
      logger.error({ err }, "rabbitmq connect failed");
      this.scheduleReconnect();
      throw err;
    }
  }

  private handleDisconnect(): void {
    this.connection = null;
    this.publishChannel = null;
    this.consumerChannels.clear();
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    const delay =
      Math.min(30_000, 1_000 * 2 ** Math.min(this.reconnectAttempts, 5)) +
      Math.floor(Math.random() * 300);
    this.reconnectAttempts += 1;
    logger.info({ delay, attempt: this.reconnectAttempts }, "rabbitmq reconnect scheduled");
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.closed) return;
      try {
        await this.connect();
      } catch {
        // doConnect already scheduled the next attempt
      }
    }, delay);
  }

  private async ensureConnected(): Promise<void> {
    if (this.isConnected) return;
    try {
      await this.connect();
    } catch (err) {
      throw new QueueUnavailableError(err instanceof Error ? err.message : "RabbitMQ is unavailable");
    }
  }

  async publish(
    exchange: string,
    routingKey: string,
    payload: unknown,
    options: PublishOptions = {},
  ): Promise<void> {
    await this.ensureConnected();
    const channel = this.publishChannel;
    if (!channel) throw new QueueUnavailableError();
    const content = Buffer.from(JSON.stringify(payload), "utf8");
    await new Promise<void>((resolve, reject) => {
      try {
        channel.publish(
          exchange,
          routingKey,
          content,
          {
            persistent: true,
            contentType: "application/json",
            messageId: options.messageId,
            priority: options.priority,
            headers: options.headers,
            timestamp: Date.now(),
          },
          (err) => {
            if (err) reject(err);
            else resolve();
          },
        );
      } catch (err) {
        reject(err);
      }
    });
  }

  async consume(def: ConsumerDefinition): Promise<void> {
    this.consumers.set(def.queue, def);
    if (this.isConnected) {
      await this.startConsumer(def);
    }
  }

  private async startConsumer(def: ConsumerDefinition): Promise<void> {
    if (!this.connection) return;
    const channel = await this.connection.createChannel();
    channel.on("error", (err) => logger.error({ err, queue: def.queue }, "rabbitmq consumer channel error"));
    channel.on("close", () => {
      if (this.consumerChannels.get(def.queue) === channel) {
        this.consumerChannels.delete(def.queue);
      }
    });
    await channel.prefetch(def.prefetch ?? 10);
    await channel.consume(
      def.queue,
      (msg) => {
        if (!msg) return;
        const task = this.dispatch(channel, def, msg);
        this.inFlight.add(task);
        void task.finally(() => this.inFlight.delete(task));
      },
      { noAck: false },
    );
    this.consumerChannels.set(def.queue, channel);
    logger.info({ queue: def.queue, prefetch: def.prefetch ?? 10 }, "consumer started");
  }

  private async dispatch(channel: Channel, def: ConsumerDefinition, msg: ConsumeMessage): Promise<void> {
    let outcome: ConsumerOutcome = "reject";
    try {
      outcome = await def.handler(msg);
    } catch (err) {
      logger.error({ err, queue: def.queue, messageId: msg.properties.messageId }, "consumer handler threw");
      outcome = "reject";
    }
    try {
      if (outcome === "ack") {
        channel.ack(msg);
      } else if (outcome === "requeue") {
        await sleep(1_000);
        channel.nack(msg, false, true);
      } else {
        channel.nack(msg, false, false);
      }
    } catch (err) {
      logger.warn({ err, queue: def.queue }, "failed to settle message; broker will redeliver it");
    }
  }

  async ping(): Promise<boolean> {
    if (!this.connection) return false;
    try {
      const channel = await this.connection.createChannel();
      await channel.close();
      return true;
    } catch {
      return false;
    }
  }

  async queueStats(): Promise<QueueStat[]> {
    await this.ensureConnected();
    const connection = this.connection;
    if (!connection) throw new QueueUnavailableError();
    const channel = await connection.createChannel();
    try {
      const queues = [QUEUES.send, QUEUES.webhook, QUEUES.retry5s, QUEUES.retry30s, QUEUES.retry5m, QUEUES.dead];
      const stats: QueueStat[] = [];
      for (const queue of queues) {
        const info = await channel.checkQueue(queue);
        stats.push({ queue, messages: info.messageCount, consumers: info.consumerCount });
      }
      return stats;
    } finally {
      try {
        await channel.close();
      } catch {
        // ignore
      }
    }
  }

  async purgeQueue(queue: string): Promise<number> {
    await this.ensureConnected();
    const connection = this.connection;
    if (!connection) throw new QueueUnavailableError();
    const channel = await connection.createChannel();
    try {
      const result = await channel.purgeQueue(queue);
      return result.messageCount;
    } finally {
      try {
        await channel.close();
      } catch {
        // ignore
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const channel of this.consumerChannels.values()) {
      try {
        await channel.close();
      } catch {
        // ignore
      }
    }
    this.consumerChannels.clear();
    if (this.inFlight.size > 0) {
      logger.info({ count: this.inFlight.size }, "waiting for in-flight messages");
      await Promise.allSettled([...this.inFlight]);
    }
    if (this.publishChannel) {
      try {
        await this.publishChannel.close();
      } catch {
        // ignore
      }
    }
    if (this.connection) {
      try {
        await this.connection.close();
      } catch {
        // ignore
      }
    }
    this.publishChannel = null;
    this.connection = null;
  }
}
