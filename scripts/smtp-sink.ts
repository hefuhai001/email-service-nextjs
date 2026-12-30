import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

async function main() {
  const port = Number(process.env.SMTP_SINK_PORT ?? 1025);
  const outDir = path.resolve(process.cwd(), "storage", "dev-sink");
  await mkdir(outDir, { recursive: true });

  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(auth, _session, callback) {
      callback(null, { user: auth.username ?? "anonymous" });
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", (err) => callback(err));
      stream.on("end", () => {
        const raw = Buffer.concat(chunks);
        const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
        void (async () => {
          try {
            const parsed = await simpleParser(raw);
            const record = {
              id,
              receivedAt: new Date().toISOString(),
              envelopeFrom: session.envelope.mailFrom && "address" in session.envelope.mailFrom
                ? session.envelope.mailFrom.address
                : null,
              envelopeTo: session.envelope.rcptTo.map((rcpt) => rcpt.address),
              from: parsed.from?.text ?? null,
              to: parsed.to ? (Array.isArray(parsed.to) ? parsed.to.map((t) => t.text) : [parsed.to.text]) : [],
              subject: parsed.subject ?? null,
              messageId: parsed.messageId ?? null,
              text: parsed.text ?? null,
              html: typeof parsed.html === "string" ? parsed.html : null,
              attachments: parsed.attachments.map((attachment) => ({
                filename: attachment.filename ?? null,
                contentType: attachment.contentType,
                size: attachment.size,
                contentBase64: attachment.content.toString("base64"),
              })),
            };
            await writeFile(path.join(outDir, `${id}.json`), JSON.stringify(record, null, 2), "utf8");
            await writeFile(path.join(outDir, `${id}.eml`), raw);
            console.log(
              JSON.stringify({
                sink: "received",
                id,
                from: record.from,
                to: record.to,
                subject: record.subject,
                attachments: record.attachments.map((a) => a.filename),
              }),
            );
            callback(null, "Message accepted");
          } catch (err) {
            console.error("failed to store message", err);
            callback(err instanceof Error ? err : new Error("failed to store message"));
          }
        })();
      });
    },
  });

  server.on("error", (err) => {
    console.error("smtp sink error:", err.message);
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`[smtp-sink] listening on 127.0.0.1:${port}, saving to ${outDir}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
