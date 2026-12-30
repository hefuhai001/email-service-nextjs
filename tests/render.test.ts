import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  parseVariableDefs,
  renderTemplate,
  resolveVariables,
  stripHtml,
  TemplateRenderError,
} from "@/lib/mailer/render";

describe("renderTemplate", () => {
  const template = {
    subject: "Hello {{ name }}",
    htmlBody: "<p>Hi {{name}}, click {{ actionUrl }}</p>",
    textBody: "Hi {{name}}, open {{actionUrl}}",
    variables: [
      { name: "name", required: true },
      { name: "actionUrl", required: true },
    ],
  };

  it("renders subject, html and text with variables", () => {
    const result = renderTemplate(template, {
      name: "Alice",
      actionUrl: "https://example.com/a",
    });
    expect(result.subject).toBe("Hello Alice");
    expect(result.html).toBe("<p>Hi Alice, click https://example.com/a</p>");
    expect(result.text).toBe("Hi Alice, open https://example.com/a");
  });

  it("escapes html in html body but not in text or subject", () => {
    const result = renderTemplate(template, {
      name: "<script>alert(1)</script>",
      actionUrl: "https://example.com/?a=1&b=2",
    });
    expect(result.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(result.html).toContain("https://example.com/?a=1&amp;b=2");
    expect(result.text).toContain("<script>alert(1)</script>");
    expect(result.subject).toContain("<script>alert(1)</script>");
  });

  it("strips newlines from the rendered subject", () => {
    const result = renderTemplate(
      { subject: "Hi {{name}}", htmlBody: "<p>x</p>", variables: [{ name: "name" }] },
      { name: "Bob\r\nBcc: evil@example.com" },
    );
    expect(result.subject).toBe("Hi Bob Bcc: evil@example.com");
    expect(result.subject).not.toMatch(/[\r\n]/);
  });

  it("throws with missing variable names when required variables are absent", () => {
    expect(() => renderTemplate(template, { name: "Alice" })).toThrow(TemplateRenderError);
    try {
      renderTemplate(template, { name: "Alice" });
    } catch (err) {
      expect(err).toBeInstanceOf(TemplateRenderError);
      expect((err as TemplateRenderError).missingVariables).toEqual(["actionUrl"]);
    }
  });

  it("uses default values for missing optional variables", () => {
    const result = renderTemplate(
      {
        subject: "Hi {{name}}",
        htmlBody: "<p>{{name}} / {{code}}</p>",
        variables: [
          { name: "name", required: true, defaultValue: "朋友" },
          { name: "code", required: false },
        ],
      },
      {},
    );
    expect(result.subject).toBe("Hi 朋友");
    expect(result.html).toBe("<p>朋友 / </p>");
  });

  it("generates plain text from html when textBody is missing", () => {
    const result = renderTemplate(
      { subject: "S", htmlBody: "<h1>Title</h1><p>Hello <b>world</b></p>" },
      {},
    );
    expect(result.text).toContain("Title");
    expect(result.text).toContain("Hello world");
    expect(result.text).not.toContain("<");
  });
});

describe("helpers", () => {
  it("escapeHtml escapes special characters", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });

  it("parseVariableDefs ignores invalid entries", () => {
    const defs = parseVariableDefs([
      { name: "valid_name", required: true },
      { name: "1invalid" },
      null,
      { name: "other", defaultValue: "x" },
    ]);
    expect(defs.map((d) => d.name)).toEqual(["valid_name", "other"]);
  });

  it("resolveVariables ignores unknown extra variables", () => {
    const vars = resolveVariables([{ name: "a", required: true }], { a: 1, extra: "x" });
    expect(vars).toEqual({ a: 1, extra: "x" });
  });

  it("stripHtml converts block elements to newlines", () => {
    expect(stripHtml("<p>one</p><p>two</p>")).toBe("one\ntwo");
  });
});
