import { getSmtpConfig, type ResolvedSmtpConfig } from "./config";
import type { MailProvider } from "./provider";
import { SmtpProvider } from "./smtp";

let cached: { fingerprint: string; provider: SmtpProvider } | null = null;

function fingerprint(config: ResolvedSmtpConfig): string {
  return JSON.stringify([
    config.host,
    config.port,
    config.security,
    config.username,
    config.password,
    config.fromName,
    config.fromEmail,
    config.replyTo,
  ]);
}

export async function getMailProvider(): Promise<{
  provider: MailProvider;
  config: ResolvedSmtpConfig;
}> {
  const config = await getSmtpConfig();
  const fp = fingerprint(config);
  if (!cached || cached.fingerprint !== fp) {
    cached?.provider.close();
    cached = { fingerprint: fp, provider: new SmtpProvider(config) };
  }
  return { provider: cached.provider, config };
}

export function closeMailProvider(): void {
  cached?.provider.close();
  cached = null;
}
