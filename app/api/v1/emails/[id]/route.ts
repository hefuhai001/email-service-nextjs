import { NextResponse } from "next/server";
import { apiKeyUnauthorized, authenticateApiKey } from "@/lib/auth/api-key";
import { prisma } from "@/lib/db";
import { serializeMessage } from "@/lib/email/service";

export async function GET(request: Request, ctx: RouteContext<"/api/v1/emails/[id]">) {
  const apiKey = await authenticateApiKey(request);
  if (!apiKey) return apiKeyUnauthorized();

  const { id } = await ctx.params;
  const message = await prisma.emailMessage.findUnique({
    where: { id },
    include: { events: { orderBy: { createdAt: "asc" } } },
  });
  if (!message) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(serializeMessage(message, message.events));
}
