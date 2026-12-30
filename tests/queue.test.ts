import { describe, expect, it } from "vitest";
import { classifySmtpError, MailError } from "@/lib/mailer/provider";
import { QUEUES, retryTierForAttempt, RETRY_TIERS } from "@/lib/queue/topology";
import { sendEmailSchema } from "@/lib/validation/email";

describe("retry tiers", () => {
  it("maps attempts to increasing delays", () => {
    expect(retryTierForAttempt(1).queue).toBe(QUEUES.retry5s);
    expect(retryTierForAttempt(2).queue).toBe(QUEUES.retry30s);
    expect(retryTierForAttempt(3).queue).toBe(QUEUES.retry5m);
    expect(retryTierForAttempt(10).queue).toBe(QUEUES.retry5m);
  });

  it("has strictly increasing TTLs", () => {
    const ttls = RETRY_TIERS.map((tier) => tier.ttl);
    expect(ttls).toEqual([...ttls].sort((a, b) => a - b));
    expect(new Set(ttls).size).toBe(ttls.length);
  });
});

describe("SMTP error classification", () => {
  it("treats 4xx responses as retryable", () => {
    const error = classifySmtpError({ responseCode: 451, message: "Try again later" });
    expect(error.retryable).toBe(true);
    expect(error.code).toBe("451");
  });

  it("prefers the SMTP response code over nodemailer's EMESSAGE code", () => {
    const temporary = classifySmtpError({
      code: "EMESSAGE",
      responseCode: 451,
      message: "Message failed: 451 Temporary failure",
    });
    expect(temporary.retryable).toBe(true);
    const permanent = classifySmtpError({
      code: "EMESSAGE",
      responseCode: 550,
      message: "Message failed: 550 Mailbox unavailable",
    });
    expect(permanent.retryable).toBe(false);
  });

  it("treats 5xx responses as permanent", () => {
    const error = classifySmtpError({ responseCode: 550, message: "Mailbox unavailable" });
    expect(error.retryable).toBe(false);
  });

  it("treats auth and envelope errors as permanent", () => {
    expect(classifySmtpError({ code: "EAUTH", message: "bad auth" }).retryable).toBe(false);
    expect(classifySmtpError({ code: "EENVELOPE", message: "bad recipient" }).retryable).toBe(false);
  });

  it("treats network errors as retryable", () => {
    expect(classifySmtpError({ code: "ECONNREFUSED", message: "refused" }).retryable).toBe(true);
    expect(classifySmtpError(new Error("timeout")).retryable).toBe(true);
  });

  it("passes through MailError instances", () => {
    const original = new MailError("boom", { retryable: false });
    expect(classifySmtpError(original)).toBe(original);
  });
});

describe("sendEmailSchema", () => {
  it("accepts a template request with a single recipient", () => {
    const parsed = sendEmailSchema.safeParse({
      to: "user@example.com",
      template: "welcome",
      variables: { name: "A", actionUrl: "https://example.com" },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.to).toEqual(["user@example.com"]);
    }
  });

  it("requires subject and content for raw emails", () => {
    expect(sendEmailSchema.safeParse({ to: "user@example.com", html: "<p>x</p>" }).success).toBe(false);
    expect(sendEmailSchema.safeParse({ to: "user@example.com", subject: "Hi" }).success).toBe(false);
    expect(
      sendEmailSchema.safeParse({ to: "user@example.com", subject: "Hi", html: "<p>x</p>" }).success,
    ).toBe(true);
  });

  it("rejects combining template with html/text", () => {
    const parsed = sendEmailSchema.safeParse({
      to: "user@example.com",
      template: "welcome",
      html: "<p>x</p>",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects invalid email addresses", () => {
    expect(sendEmailSchema.safeParse({ to: "not-an-email", subject: "Hi", text: "x" }).success).toBe(false);
  });

  it("rejects scheduledAt more than a year in the future", () => {
    const farFuture = new Date(Date.now() + 400 * 24 * 3600 * 1000).toISOString();
    expect(
      sendEmailSchema.safeParse({
        to: "user@example.com",
        subject: "Hi",
        text: "x",
        scheduledAt: farFuture,
      }).success,
    ).toBe(false);
  });
});
