"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createSessionCookie, destroySessionCookie } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

export interface LoginState {
  error?: string;
}

const MAX_FAILED_ATTEMPTS = 8;
const MAX_FAILED_ATTEMPTS_PER_IP = 20;
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function pruneFailures(now: number): void {
  for (const [key, entry] of failedAttempts) {
    if (entry.resetAt <= now) failedAttempts.delete(key);
  }
}

function isRateLimited(key: string, limit: number): boolean {
  const entry = failedAttempts.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    failedAttempts.delete(key);
    return false;
  }
  return entry.count >= limit;
}

function recordFailure(key: string): void {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    failedAttempts.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

async function clientIp(): Promise<string> {
  const headerList = await headers();
  const forwarded = headerList.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headerList.get("x-real-ip") ?? "unknown";
}

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const password = String(formData.get("password") ?? "");
  const nextRaw = String(formData.get("next") ?? "/");
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";

  if (!email || !password) {
    return { error: "请输入邮箱和密码" };
  }

  const ip = await clientIp();
  const ipKey = `ip:${ip}`;
  if (isRateLimited(ipKey, MAX_FAILED_ATTEMPTS_PER_IP) || isRateLimited(`${ip}:${email}`, MAX_FAILED_ATTEMPTS)) {
    return { error: "登录尝试次数过多，请 5 分钟后再试" };
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    pruneFailures(Date.now());
    recordFailure(ipKey);
    recordFailure(`${ip}:${email}`);
    return { error: "邮箱或密码错误" };
  }

  failedAttempts.delete(`${ip}:${email}`);
  await createSessionCookie({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  });
  redirect(next);
}

export async function logoutAction(): Promise<void> {
  await destroySessionCookie();
  redirect("/login");
}
