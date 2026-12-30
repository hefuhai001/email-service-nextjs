import { NextResponse } from "next/server";
import { apiKeyUnauthorized, authenticateApiKey } from "@/lib/auth/api-key";
import { EmailServiceError, serializeMessage, submitEmail } from "@/lib/email/service";
import { logger } from "@/lib/logger";
import { sendEmailSchema } from "@/lib/validation/email";

const MAX_BODY_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request) {
  const apiKey = await authenticateApiKey(request);
  if (!apiKey) return apiKeyUnauthorized();

  let raw: ArrayBuffer;
  try {
    raw = await request.arrayBuffer();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (raw.byteLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = sendEmailSchema.safeParse(body);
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

  try {
    const result = await submitEmail(parsed.data, {
      idempotencyKey: request.headers.get("idempotency-key"),
    });
    return NextResponse.json(serializeMessage(result.message), {
      status: result.idempotent ? 200 : 202,
    });
  } catch (err) {
    if (err instanceof EmailServiceError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.status },
      );
    }
    logger.error({ err, apiKeyId: apiKey.id }, "failed to submit email");
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
