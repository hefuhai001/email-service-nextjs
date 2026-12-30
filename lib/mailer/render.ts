export interface TemplateVariableDef {
  name: string;
  label?: string;
  required?: boolean;
  defaultValue?: string;
}

export interface RenderableTemplate {
  subject: string;
  htmlBody: string;
  textBody?: string | null;
  variables?: unknown;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export const VARIABLE_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

export class TemplateRenderError extends Error {
  readonly missingVariables: string[];

  constructor(message: string, missingVariables: string[] = []) {
    super(message);
    this.name = "TemplateRenderError";
    this.missingVariables = missingVariables;
  }
}

export function parseVariableDefs(raw: unknown): TemplateVariableDef[] {
  if (!Array.isArray(raw)) return [];
  const defs: TemplateVariableDef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!VARIABLE_NAME_RE.test(name)) continue;
    defs.push({
      name,
      label: typeof obj.label === "string" && obj.label ? obj.label : undefined,
      required: obj.required === true || obj.required === "true",
      defaultValue: typeof obj.defaultValue === "string" ? obj.defaultValue : undefined,
    });
  }
  return defs;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function substitute(template: string, vars: Record<string, unknown>, escape: boolean): string {
  return template.replace(PLACEHOLDER_RE, (_match, name: string) => {
    const value = vars[name];
    if (value === undefined || value === null) return "";
    const text = String(value);
    return escape ? escapeHtml(text) : text;
  });
}

export function resolveVariables(
  defs: TemplateVariableDef[],
  input: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const vars: Record<string, unknown> = { ...(input ?? {}) };
  const missing: string[] = [];
  for (const def of defs) {
    const value = vars[def.name];
    const empty = value === undefined || value === null || value === "";
    if (!empty) continue;
    if (def.defaultValue !== undefined) {
      vars[def.name] = def.defaultValue;
    } else if (def.required) {
      missing.push(def.name);
    } else {
      vars[def.name] = "";
    }
  }
  if (missing.length > 0) {
    throw new TemplateRenderError(`Missing required template variables: ${missing.join(", ")}`, missing);
  }
  return vars;
}

export function renderTemplate(
  template: RenderableTemplate,
  inputVars: Record<string, unknown> | null | undefined,
): RenderedEmail {
  const defs = parseVariableDefs(template.variables);
  const vars = resolveVariables(defs, inputVars);
  const subject = substitute(template.subject, vars, false).replace(/[\r\n]+/g, " ").trim();
  const html = substitute(template.htmlBody, vars, true);
  const text = template.textBody ? substitute(template.textBody, vars, false) : stripHtml(html);
  return { subject, html, text };
}

export function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
