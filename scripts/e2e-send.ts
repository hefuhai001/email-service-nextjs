import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { generateApiKey } from "@/lib/crypto";
import { prisma } from "@/lib/db";

const APP_URL = process.env.APP_URL ?? "http://localhost:3000";
const SINK_DIR = path.resolve(process.cwd(), "storage", "dev-sink");
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "";

interface SinkAttachment {
  filename: string | null;
  contentType: string;
  size: number;
  contentBase64: string;
}

interface SinkMessage {
  id: string;
  from: string | null;
  to: string[];
  subject: string | null;
  messageId: string | null;
  text: string | null;
  html: string | null;
  attachments: SinkAttachment[];
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

async function listSinkMessages(): Promise<SinkMessage[]> {
  let files: string[] = [];
  try {
    files = await readdir(SINK_DIR);
  } catch {
    return [];
  }
  const messages: SinkMessage[] = [];
  for (const file of files.filter((f) => f.endsWith(".json")).sort()) {
    try {
      messages.push(JSON.parse(await readFile(path.join(SINK_DIR, file), "utf8")) as SinkMessage);
    } catch {
      // ignore partially written files
    }
  }
  return messages;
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
    await sleep(300);
  }
}

interface ApiResponse {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json: any;
  text: string;
}

async function api(
  route: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse> {
  const res = await fetch(`${APP_URL}${route}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response
  }
  return { status: res.status, json, text };
}

async function main() {
  const health = await api("/api/health");
  assert(health.status === 200, `health check failed: ${health.text}`);
  console.log("[e2e] health OK");

  const key = generateApiKey();
  const apiKeyRecord = await prisma.apiKey.create({
    data: { name: `e2e-${Date.now()}`, keyPrefix: key.prefix, keyHash: key.hash },
  });
  const token = key.plaintext;
  const marker = randomUUID().slice(0, 8);
  const originalSmtp = await prisma.smtpSetting.findUnique({ where: { id: 1 } });

  await prisma.smtpSetting.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      host: "127.0.0.1",
      port: 1025,
      security: "NONE",
      username: "",
      passwordEnc: "",
      fromName: "Email Service",
      fromEmail: "noreply@example.com",
    },
    update: {
      host: "127.0.0.1",
      port: 1025,
      security: "NONE",
      username: "",
      passwordEnc: "",
      fromName: "Email Service",
      fromEmail: "noreply@example.com",
    },
  });

  try {
    // 1. Template email
    const recipientName = `测试用户-${marker}`;
    const actionUrl = `https://example.com/verify/${marker}`;
    const idemKey = `e2e-template-${marker}`;
    const templateBody = {
      to: "e2e-recipient@example.com",
      template: "welcome",
      variables: { name: recipientName, actionUrl },
      metadata: { test: "e2e" },
    };
    const submit = await api("/api/v1/emails", {
      method: "POST",
      token,
      headers: { "Idempotency-Key": idemKey },
      body: templateBody,
    });
    assert(submit.status === 202, `expected 202, got ${submit.status}: ${submit.text}`);
    const messageId = submit.json.id as string;
    assert(typeof messageId === "string", "message id returned");

    const sent = await waitFor(
      async () => {
        const res = await api(`/api/v1/emails/${messageId}`, { token });
        return res.json?.status === "SENT" ? res.json : null;
      },
      20_000,
      "template message to become SENT",
    );
    assert(sent.sentAt, "sentAt is set");
    const expectedSubject = `欢迎加入，${recipientName}！`;
    const templateMail = await waitFor(
      async () => (await listSinkMessages()).find((m) => m.subject === expectedSubject),
      10_000,
      "template email in SMTP sink",
    );
    assert(templateMail.html?.includes(recipientName), "html contains rendered name");
    assert(templateMail.text?.includes(actionUrl), "text contains rendered actionUrl");
    console.log("[e2e] template email sent and verified");

    // 2. Idempotency
    const replay = await api("/api/v1/emails", {
      method: "POST",
      token,
      headers: { "Idempotency-Key": idemKey },
      body: templateBody,
    });
    assert(replay.status === 200, `expected 200 on replay, got ${replay.status}`);
    assert(replay.json.id === messageId, "replay returns the same message id");
    const conflict = await api("/api/v1/emails", {
      method: "POST",
      token,
      headers: { "Idempotency-Key": idemKey },
      body: { ...templateBody, variables: { name: "other", actionUrl } },
    });
    assert(conflict.status === 409, `expected 409 on conflicting idempotency key, got ${conflict.status}`);
    await sleep(1_000);
    const duplicates = (await listSinkMessages()).filter((m) => m.subject === expectedSubject);
    assert(duplicates.length === 1, `expected exactly 1 delivered email, got ${duplicates.length}`);
    console.log("[e2e] idempotency verified");

    // 3. Raw HTML with attachment
    const rawSubject = `Raw test ${marker}`;
    const attachmentContent = `attachment-content-${marker}`;
    const rawSubmit = await api("/api/v1/emails", {
      method: "POST",
      token,
      body: {
        to: ["e2e-recipient@example.com"],
        subject: rawSubject,
        html: `<p>Hello ${marker}</p>`,
        attachments: [
          {
            filename: "note.txt",
            contentType: "text/plain",
            contentBase64: Buffer.from(attachmentContent).toString("base64"),
          },
        ],
      },
    });
    assert(rawSubmit.status === 202, `expected 202 for raw email, got ${rawSubmit.status}: ${rawSubmit.text}`);
    const rawId = rawSubmit.json.id as string;
    await waitFor(
      async () => {
        const res = await api(`/api/v1/emails/${rawId}`, { token });
        return res.json?.status === "SENT" ? res.json : null;
      },
      20_000,
      "raw message to become SENT",
    );
    const rawMail = await waitFor(
      async () => (await listSinkMessages()).find((m) => m.subject === rawSubject),
      10_000,
      "raw email in SMTP sink",
    );
    assert(rawMail.html?.includes(`Hello ${marker}`), "raw html delivered");
    const attachment = rawMail.attachments.find((a) => a.filename === "note.txt");
    assert(attachment, "attachment delivered");
    assert(
      Buffer.from(attachment.contentBase64, "base64").toString("utf8") === attachmentContent,
      "attachment content matches",
    );
    console.log("[e2e] raw html + attachment verified");

    // 4. Scheduled email and cancellation
    const scheduledSubject = `Scheduled ${marker}`;
    const scheduledSubmit = await api("/api/v1/emails", {
      method: "POST",
      token,
      body: {
        to: "e2e-recipient@example.com",
        subject: scheduledSubject,
        text: `scheduled body ${marker}`,
        scheduledAt: new Date(Date.now() + 6_000).toISOString(),
      },
    });
    assert(scheduledSubmit.status === 202, `expected 202 for scheduled email, got ${scheduledSubmit.status}`);
    assert(scheduledSubmit.json.status === "SCHEDULED", "initial status is SCHEDULED");
    const scheduledId = scheduledSubmit.json.id as string;
    const scheduledSent = await waitFor(
      async () => {
        const res = await api(`/api/v1/emails/${scheduledId}`, { token });
        return res.json?.status === "SENT" ? res.json : null;
      },
      50_000,
      "scheduled message to become SENT",
    );
    assert(scheduledSent.sentAt, "scheduled message has sentAt");
    await waitFor(
      async () => (await listSinkMessages()).find((m) => m.subject === scheduledSubject),
      10_000,
      "scheduled email in SMTP sink",
    );
    console.log("[e2e] scheduled sending verified");

    const cancelSubmit = await api("/api/v1/emails", {
      method: "POST",
      token,
      body: {
        to: "e2e-recipient@example.com",
        subject: `Cancelled ${marker}`,
        text: "should never be sent",
        scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
      },
    });
    assert(cancelSubmit.status === 202, "cancel target created");
    const cancelId = cancelSubmit.json.id as string;
    const cancelled = await api(`/api/v1/emails/${cancelId}/cancel`, { method: "POST", token });
    assert(cancelled.status === 200 && cancelled.json.status === "CANCELLED", `cancel failed: ${cancelled.text}`);
    console.log("[e2e] cancellation verified");

    // 5. Auth
    const unauthorized = await api(`/api/v1/emails/${messageId}`, { token: "esk_invalid" });
    assert(unauthorized.status === 401, `expected 401 for invalid key, got ${unauthorized.status}`);
    const missingAuth = await api("/api/v1/emails", { method: "POST", body: {} });
    assert(missingAuth.status === 401, `expected 401 without key, got ${missingAuth.status}`);
    console.log("[e2e] API key auth verified");

    // 6. Webhook delivery receipt
    assert(WEBHOOK_SECRET, "WEBHOOK_SECRET must be set for webhook test");
    const webhook = await api("/api/webhooks/provider", {
      method: "POST",
      headers: { "X-Webhook-Secret": WEBHOOK_SECRET },
      body: { messageId, event: "delivered", email: "e2e-recipient@example.com" },
    });
    assert(webhook.status === 202, `expected 202 from webhook, got ${webhook.status}: ${webhook.text}`);
    const delivered = await waitFor(
      async () => {
        const res = await api(`/api/v1/emails/${messageId}`, { token });
        const message = res.json;
        if (message?.status !== "DELIVERED") return null;
        if (!message.events?.some((event: { type: string }) => event.type === "delivered")) return null;
        return message;
      },
      10_000,
      "message to become DELIVERED with event",
    );
    assert(delivered.deliveredAt, "deliveredAt set");
    console.log("[e2e] webhook receipt verified");

    console.log("[e2e] ALL PASSED");
  } finally {
    if (originalSmtp) {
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
    } else {
      await prisma.smtpSetting.delete({ where: { id: 1 } }).catch(() => undefined);
    }
    await prisma.apiKey.delete({ where: { id: apiKeyRecord.id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[e2e] FAILED", err);
  process.exit(1);
});
