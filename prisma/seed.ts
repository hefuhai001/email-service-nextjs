import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { encryptSecret, generateApiKey } from "@/lib/crypto";

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@example.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin123";

function welcomeHtml() {
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="background:#111827;padding:24px 32px;color:#ffffff;font-size:18px;font-weight:600;">Email Service</td>
            </tr>
            <tr>
              <td style="padding:32px;color:#1f2937;font-size:15px;line-height:1.7;">
                <h1 style="margin:0 0 16px;font-size:22px;color:#111827;">欢迎加入，{{name}}！</h1>
                <p style="margin:0 0 16px;">感谢你注册我们的服务。点击下方按钮完成邮箱验证，即可开始使用。</p>
                <p style="margin:0 0 24px;">
                  <a href="{{actionUrl}}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">验证邮箱</a>
                </p>
                <p style="margin:0;color:#6b7280;font-size:13px;">如果按钮无法点击，请复制以下链接到浏览器打开：<br />{{actionUrl}}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px;background:#f9fafb;color:#9ca3af;font-size:12px;">此邮件由系统自动发送，请勿直接回复。</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function verifyCodeHtml() {
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:32px;color:#1f2937;font-size:15px;line-height:1.7;">
                <p style="margin:0 0 16px;">{{name}}，你好：</p>
                <p style="margin:0 0 16px;">你正在进行邮箱验证，验证码为：</p>
                <p style="margin:0 0 24px;font-size:32px;font-weight:700;letter-spacing:8px;color:#2563eb;">{{code}}</p>
                <p style="margin:0;color:#6b7280;font-size:13px;">验证码 10 分钟内有效，请勿泄露给他人。</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function main() {
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {},
    create: {
      email: ADMIN_EMAIL,
      name: "Administrator",
      passwordHash,
      role: "ADMIN",
    },
  });
  console.log(`[seed] admin user ready: ${admin.email}`);

  const existingSmtp = await prisma.smtpSetting.findUnique({ where: { id: 1 } });
  if (!existingSmtp) {
    const port = Number(process.env.SMTP_PORT ?? 1025);
    const secure = process.env.SMTP_SECURE === "true" || process.env.SMTP_SECURE === "1";
    const security = secure ? "SSL_TLS" : port === 587 ? "STARTTLS" : "NONE";
    await prisma.smtpSetting.create({
      data: {
        id: 1,
        host: process.env.SMTP_HOST ?? "localhost",
        port,
        security,
        username: process.env.SMTP_USER ?? "",
        passwordEnc: encryptSecret(process.env.SMTP_PASS ?? ""),
        fromName: process.env.MAIL_FROM_NAME ?? "Email Service",
        fromEmail: process.env.MAIL_FROM_EMAIL ?? "noreply@example.com",
      },
    });
    console.log("[seed] SMTP setting initialized from environment");
  } else {
    console.log("[seed] SMTP setting already exists, skipped");
  }

  const templates = [
    {
      slug: "welcome",
      name: "欢迎邮件",
      subject: "欢迎加入，{{name}}！",
      htmlBody: welcomeHtml(),
      textBody:
        "欢迎加入，{{name}}！\n\n感谢你注册我们的服务。请打开以下链接完成邮箱验证：\n{{actionUrl}}\n\n此邮件由系统自动发送，请勿直接回复。",
      variables: [
        { name: "name", label: "用户名", required: true, defaultValue: "朋友" },
        { name: "actionUrl", label: "验证链接", required: true, defaultValue: "https://example.com/verify" },
      ],
    },
    {
      slug: "verify-code",
      name: "验证码邮件",
      subject: "你的验证码是 {{code}}",
      htmlBody: verifyCodeHtml(),
      textBody: "{{name}}，你好：\n\n你正在进行邮箱验证，验证码为：{{code}}\n\n验证码 10 分钟内有效，请勿泄露给他人。",
      variables: [
        { name: "name", label: "用户名", required: true, defaultValue: "朋友" },
        { name: "code", label: "验证码", required: true, defaultValue: "123456" },
      ],
    },
  ];

  for (const tpl of templates) {
    const existing = await prisma.template.findUnique({ where: { slug: tpl.slug } });
    if (existing) {
      console.log(`[seed] template already exists: ${tpl.slug}`);
      continue;
    }
    await prisma.template.create({
      data: {
        slug: tpl.slug,
        name: tpl.name,
        subject: tpl.subject,
        htmlBody: tpl.htmlBody,
        textBody: tpl.textBody,
        variables: tpl.variables,
        status: "PUBLISHED",
        currentVersion: 1,
        createdById: admin.id,
        versions: {
          create: {
            version: 1,
            name: tpl.name,
            subject: tpl.subject,
            htmlBody: tpl.htmlBody,
            textBody: tpl.textBody,
            variables: tpl.variables,
            createdById: admin.id,
          },
        },
      },
    });
    console.log(`[seed] template created: ${tpl.slug}`);
  }

  const existingKeyCount = await prisma.apiKey.count();
  if (existingKeyCount === 0) {
    const { plaintext, prefix, hash } = generateApiKey();
    await prisma.apiKey.create({
      data: {
        name: "Default API Key",
        keyPrefix: prefix,
        keyHash: hash,
        createdById: admin.id,
      },
    });
    console.log("[seed] API key created (shown once, store it securely):");
    console.log(`[seed] API_KEY=${plaintext}`);
  } else {
    console.log("[seed] API key already exists, skipped");
  }
}

main()
  .catch((error) => {
    console.error("[seed] failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
