export interface OutgoingAttachment {
  filename: string;
  contentType?: string;
  content: Buffer;
}

export interface OutgoingMail {
  fromName?: string | null;
  fromEmail: string;
  replyTo?: string | null;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  attachments?: OutgoingAttachment[];
  messageId?: string;
}

export interface SendResult {
  providerMessageId: string;
  accepted: string[];
  rejected: string[];
  response?: string;
}

export interface MailProvider {
  send(mail: OutgoingMail): Promise<SendResult>;
  verify(): Promise<void>;
  close(): void;
}

export class MailError extends Error {
  readonly retryable: boolean;
  readonly code?: string;

  constructor(message: string, options: { retryable: boolean; code?: string; cause?: unknown }) {
    super(message);
    this.name = "MailError";
    this.retryable = options.retryable;
    this.code = options.code;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export function classifySmtpError(err: unknown): MailError {
  if (err instanceof MailError) return err;
  const e = (err ?? {}) as { code?: string; responseCode?: number; message?: string; response?: string };
  const code = typeof e.code === "string" ? e.code : undefined;
  const responseCode = typeof e.responseCode === "number" ? e.responseCode : undefined;
  const message = e.message ?? "SMTP send failed";

  let retryable = true;
  if (responseCode !== undefined) {
    retryable = responseCode >= 400 && responseCode < 500;
  } else if (code === "EAUTH" || code === "EENVELOPE" || code === "EMESSAGE") {
    retryable = false;
  }
  return new MailError(message, {
    retryable,
    code: code ?? (responseCode !== undefined ? String(responseCode) : undefined),
    cause: err,
  });
}
