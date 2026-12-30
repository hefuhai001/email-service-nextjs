import { z } from "zod";

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_SIZE = 15 * 1024 * 1024;

export const attachmentInputSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(127).optional(),
  contentBase64: z.string().min(1),
});

export const sendEmailSchema = z
  .object({
    from: z.email().optional(),
    to: z
      .union([z.email(), z.array(z.email()).min(1).max(50)])
      .transform((value) => (Array.isArray(value) ? value : [value])),
    cc: z.array(z.email()).max(50).optional(),
    bcc: z.array(z.email()).max(50).optional(),
    replyTo: z.email().optional(),
    subject: z.string().trim().min(1).max(500).optional(),
    html: z.string().min(1).optional(),
    text: z.string().min(1).optional(),
    template: z.string().trim().min(1).max(100).optional(),
    variables: z.record(z.string(), z.unknown()).optional(),
    attachments: z.array(attachmentInputSchema).max(MAX_ATTACHMENTS).optional(),
    scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
    priority: z.number().int().min(0).max(5).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.template) {
      if (data.html || data.text) {
        ctx.addIssue({
          code: "custom",
          message: "html/text cannot be combined with template",
          path: ["template"],
        });
      }
    } else {
      if (!data.subject) {
        ctx.addIssue({
          code: "custom",
          message: "subject is required when not using a template",
          path: ["subject"],
        });
      }
      if (!data.html && !data.text) {
        ctx.addIssue({
          code: "custom",
          message: "html or text is required when not using a template",
          path: ["html"],
        });
      }
    }
    if (data.scheduledAt) {
      const time = new Date(data.scheduledAt).getTime();
      const maxTime = Date.now() + 365 * 24 * 60 * 60 * 1000;
      if (time > maxTime) {
        ctx.addIssue({
          code: "custom",
          message: "scheduledAt cannot be more than one year in the future",
          path: ["scheduledAt"],
        });
      }
    }
  });

export type SendEmailInput = z.infer<typeof sendEmailSchema>;

export const templateVariableSchema = z.object({
  name: z.string().trim().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "Invalid variable name"),
  label: z.string().trim().max(100).optional(),
  required: z.boolean().optional(),
  defaultValue: z.string().max(500).optional(),
});

export const templateInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase letters, numbers and hyphens"),
  name: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(500),
  htmlBody: z.string().min(1),
  textBody: z.string().optional().nullable(),
  variables: z.array(templateVariableSchema).max(50).optional(),
});

export type TemplateInput = z.infer<typeof templateInputSchema>;
