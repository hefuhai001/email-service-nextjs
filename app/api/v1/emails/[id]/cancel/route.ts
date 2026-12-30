import { NextResponse } from "next/server";
import { apiKeyUnauthorized, authenticateApiKey } from "@/lib/auth/api-key";
import { cancelEmail, EmailServiceError, serializeMessage } from "@/lib/email/service";
import { logger } from "@/lib/logger";

export async function POST(request: Request, ctx: RouteContext<"/api/v1/emails/[id]/cancel">) {
  const apiKey = await authenticateApiKey(request);
  if (!apiKey) return apiKeyUnauthorized();

  const { id } = await ctx.params;
  try {
    const message = await cancelEmail(id);
    return NextResponse.json(serializeMessage(message));
  } catch (err) {
    if (err instanceof EmailServiceError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    logger.error({ err, messageId: id }, "failed to cancel email");
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
