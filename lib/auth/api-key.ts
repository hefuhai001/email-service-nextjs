import { NextResponse } from "next/server";
import { sha256Hex } from "@/lib/crypto";
import { prisma } from "@/lib/db";

export interface AuthenticatedApiKey {
  id: string;
  name: string;
  keyPrefix: string;
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export async function authenticateApiKey(request: Request): Promise<AuthenticatedApiKey | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const record = await prisma.apiKey.findUnique({ where: { keyHash: sha256Hex(token) } });
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) return null;

  void prisma.apiKey
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined);

  return { id: record.id, name: record.name, keyPrefix: record.keyPrefix };
}

export function apiKeyUnauthorized(): NextResponse {
  return NextResponse.json(
    { error: "Unauthorized", message: "Missing or invalid API key" },
    { status: 401 },
  );
}
