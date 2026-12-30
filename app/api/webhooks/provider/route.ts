import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { publishWebhookEvent } from "@/lib/queue/publisher";

const webhookSchema = z.object({
  messageId: z.string().min(1).max(100),
  event: z.string().trim().min(1).max(50),
  email: z.email().optional(),
  detail: z.record(z.string(), z.unknown()).optional(),
});

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const secret = getEnv().WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "Webhook endpoint is not configured (WEBHOOK_SECRET is empty)" },
      { status: 503 },
    );
  }
  const provided = request.headers.get("x-webhook-secret") ?? "";
  if (!secretMatches(provided, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = webhookSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  const { messageId, event, email, detail } = parsed.data;
  const mergedDetail: Record<string, unknown> = { ...(detail ?? {}) };
  if (email) mergedDetail.email = email;

  try {
    await publishWebhookEvent(messageId, event.toLowerCase(), mergedDetail);
    return NextResponse.json({ accepted: true }, { status: 202 });
  } catch (err) {
    logger.error({ err, messageId, event }, "failed to enqueue webhook event");
    return NextResponse.json({ error: "Queue unavailable" }, { status: 503 });
  }
}
