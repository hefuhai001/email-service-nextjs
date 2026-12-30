import nodemailer, { type Transporter } from "nodemailer";
import type { ResolvedSmtpConfig } from "./config";
import {
  classifySmtpError,
  type MailProvider,
  type OutgoingMail,
  type SendResult,
} from "./provider";

function formatFrom(name: string | null | undefined, email: string): string {
  if (!name) return email;
  return `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" <${email}>`;
}

export class SmtpProvider implements MailProvider {
  private readonly transporter: Transporter;

  constructor(private readonly config: ResolvedSmtpConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.security === "SSL_TLS",
      requireTLS: config.security === "STARTTLS",
      ignoreTLS: config.security === "NONE",
      auth: config.username ? { user: config.username, pass: config.password } : undefined,
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      tls: { rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false" },
    });
  }

  async send(mail: OutgoingMail): Promise<SendResult> {
    try {
      const info = await this.transporter.sendMail({
        from: formatFrom(mail.fromName, mail.fromEmail),
        to: mail.to,
        cc: mail.cc && mail.cc.length > 0 ? mail.cc : undefined,
        bcc: mail.bcc && mail.bcc.length > 0 ? mail.bcc : undefined,
        replyTo: mail.replyTo ?? undefined,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        attachments: mail.attachments?.map((attachment) => ({
          filename: attachment.filename,
          contentType: attachment.contentType,
          content: attachment.content,
        })),
        messageId: mail.messageId,
      });
      return {
        providerMessageId: info.messageId,
        accepted: (info.accepted ?? []).map(String),
        rejected: (info.rejected ?? []).map(String),
        response: info.response,
      };
    } catch (err) {
      throw classifySmtpError(err);
    }
  }

  async verify(): Promise<void> {
    try {
      await this.transporter.verify();
    } catch (err) {
      throw classifySmtpError(err);
    }
  }

  close(): void {
    this.transporter.close();
  }
}
