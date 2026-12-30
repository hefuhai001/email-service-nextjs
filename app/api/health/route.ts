import { connection, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getQueue } from "@/lib/queue/client";

export async function GET() {
  await connection();
  const checks = { database: false, rabbitmq: false };

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = true;
  } catch {
    checks.database = false;
  }

  try {
    const queue = getQueue();
    if (queue.isConnected) {
      checks.rabbitmq = await queue.ping();
    } else {
      await queue.connect();
      checks.rabbitmq = await queue.ping();
    }
  } catch {
    checks.rabbitmq = false;
  }

  const ok = checks.database && checks.rabbitmq;
  return NextResponse.json(
    {
      status: ok ? "ok" : "degraded",
      checks,
      timestamp: new Date().toISOString(),
    },
    { status: ok ? 200 : 503 },
  );
}
