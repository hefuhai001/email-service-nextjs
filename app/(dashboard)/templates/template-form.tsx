"use client";

import { useActionState, useState } from "react";
import {
  previewTemplateAction,
  saveTemplateAction,
  testSendTemplateAction,
  type TemplateFormState,
} from "./actions";

interface VariableRow {
  name: string;
  label: string;
  required: boolean;
  defaultValue: string;
}

export interface TemplateFormInitial {
  id: string;
  slug: string;
  name: string;
  subject: string;
  htmlBody: string;
  textBody: string | null;
  variables: VariableRow[];
}

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-500";

export function TemplateForm({
  template,
  canWrite,
}: {
  template?: TemplateFormInitial;
  canWrite: boolean;
}) {
  const [variables, setVariables] = useState<VariableRow[]>(
    template?.variables.map((item) => ({
      name: item.name,
      label: item.label ?? "",
      required: Boolean(item.required),
      defaultValue: item.defaultValue ?? "",
    })) ?? [],
  );
  const [saveState, saveAction, savePending] = useActionState<TemplateFormState, FormData>(
    saveTemplateAction,
    {},
  );
  const [previewState, previewAction, previewPending] = useActionState<
    TemplateFormState,
    FormData
  >(previewTemplateAction, {});
  const [testState, testAction, testPending] = useActionState<TemplateFormState, FormData>(
    testSendTemplateAction,
    {},
  );

  const serializedVariables = JSON.stringify(
    variables
      .filter((row) => row.name.trim())
      .map((row) => ({
        name: row.name.trim(),
        ...(row.label.trim() ? { label: row.label.trim() } : {}),
        required: row.required,
        ...(row.defaultValue !== "" ? { defaultValue: row.defaultValue } : {}),
      })),
  );

  function updateRow(index: number, patch: Partial<VariableRow>) {
    setVariables((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <form action={saveAction} className="space-y-5">
      {template ? <input type="hidden" name="id" value={template.id} /> : null}
      <input type="hidden" name="variablesJson" value={serializedVariables} />

      {!canWrite ? (
        <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-xs text-amber-700 ring-1 ring-amber-100">
          当前账号为只读角色，无法修改模板。
        </p>
      ) : null}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="name" className="mb-1.5 block text-sm font-medium text-slate-700">
              模板名称
            </label>
            <input
              id="name"
              name="name"
              required
              disabled={!canWrite}
              defaultValue={template?.name ?? ""}
              placeholder="例如：欢迎邮件"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="slug" className="mb-1.5 block text-sm font-medium text-slate-700">
              模板标识（slug）
            </label>
            <input
              id="slug"
              name="slug"
              required
              disabled={!canWrite}
              defaultValue={template?.slug ?? ""}
              placeholder="例如：welcome"
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              className={`${inputClass} font-mono`}
            />
            <p className="mt-1 text-[11px] text-slate-400">仅小写字母、数字与连字符，API 通过该标识引用模板</p>
          </div>
        </div>

        <div className="mt-4">
          <label htmlFor="subject" className="mb-1.5 block text-sm font-medium text-slate-700">
            邮件主题
          </label>
          <input
            id="subject"
            name="subject"
            required
            disabled={!canWrite}
            defaultValue={template?.subject ?? ""}
            placeholder="例如：欢迎加入，{{name}}！"
            className={inputClass}
          />
        </div>

        <div className="mt-4">
          <label htmlFor="htmlBody" className="mb-1.5 block text-sm font-medium text-slate-700">
            HTML 正文
          </label>
          <textarea
            id="htmlBody"
            name="htmlBody"
            required
            disabled={!canWrite}
            defaultValue={template?.htmlBody ?? ""}
            rows={14}
            placeholder="<p>你好 {{name}}，</p>"
            className={`${inputClass} font-mono text-xs leading-relaxed`}
          />
          <p className="mt-1 text-[11px] text-slate-400">
            使用 {"{{变量名}}"} 占位符；变量值写入 HTML 时会自动进行转义
          </p>
        </div>

        <div className="mt-4">
          <label htmlFor="textBody" className="mb-1.5 block text-sm font-medium text-slate-700">
            纯文本正文（可选）
          </label>
          <textarea
            id="textBody"
            name="textBody"
            disabled={!canWrite}
            defaultValue={template?.textBody ?? ""}
            rows={4}
            placeholder="留空时将自动从 HTML 正文提取纯文本"
            className={`${inputClass} font-mono text-xs leading-relaxed`}
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">变量定义</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              声明模板中使用的变量；必填变量缺失时 API 会返回 422 错误
            </p>
          </div>
          {canWrite ? (
            <button
              type="button"
              onClick={() =>
                setVariables((rows) => [
                  ...rows,
                  { name: "", label: "", required: true, defaultValue: "" },
                ])
              }
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              + 添加变量
            </button>
          ) : null}
        </div>

        {variables.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-500">
            尚未定义变量，模板中可直接写静态内容。
          </p>
        ) : (
          <div className="space-y-2">
            {variables.map((row, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_1fr_auto] sm:items-center">
                <input
                  value={row.name}
                  disabled={!canWrite}
                  onChange={(event) => updateRow(index, { name: event.target.value })}
                  placeholder="变量名 name"
                  className={`${inputClass} font-mono text-xs`}
                />
                <input
                  value={row.label}
                  disabled={!canWrite}
                  onChange={(event) => updateRow(index, { label: event.target.value })}
                  placeholder="显示名称（可选）"
                  className={inputClass}
                />
                <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={row.required}
                    disabled={!canWrite}
                    onChange={(event) => updateRow(index, { required: event.target.checked })}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  必填
                </label>
                <input
                  value={row.defaultValue}
                  disabled={!canWrite}
                  onChange={(event) => updateRow(index, { defaultValue: event.target.value })}
                  placeholder="默认值 / 预览测试值"
                  className={inputClass}
                />
                {canWrite ? (
                  <button
                    type="button"
                    onClick={() => setVariables((rows) => rows.filter((_, i) => i !== index))}
                    className="rounded-lg px-2 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    删除
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <label htmlFor="testRecipient" className="mb-1.5 block text-sm font-medium text-slate-700">
              测试收件人
            </label>
            <input
              id="testRecipient"
              name="testRecipient"
              type="email"
              disabled={!canWrite}
              placeholder="you@example.com"
              className={inputClass}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              formAction={previewAction}
              disabled={previewPending}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
            >
              {previewPending ? "渲染中…" : "预览"}
            </button>
            <button
              type="submit"
              formAction={testAction}
              disabled={!canWrite || testPending}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
            >
              {testPending ? "发送中…" : "发送测试邮件"}
            </button>
            {canWrite ? (
              <button
                type="submit"
                disabled={savePending}
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
              >
                {savePending ? "保存中…" : "保存模板"}
              </button>
            ) : null}
          </div>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          预览与测试发送使用变量的“默认值”作为示例值，未填写时使用“示例变量名”；测试发送会立即通过当前 SMTP 配置发送并返回真实结果
        </p>

        {saveState.error ? (
          <p className="mt-3 rounded-lg bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-100">
            {saveState.error}
          </p>
        ) : null}
        {saveState.success ? (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 ring-1 ring-emerald-100">
            {saveState.success}
          </p>
        ) : null}
        {previewState.error ? (
          <p className="mt-3 rounded-lg bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-100">
            预览失败：{previewState.error}
          </p>
        ) : null}
        {testState.error ? (
          <p className="mt-3 rounded-lg bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-100">
            测试发送失败：{testState.error}
          </p>
        ) : null}
        {testState.testMessageId ? (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 ring-1 ring-emerald-100">
            测试邮件已发送成功（SMTP 服务器已接受），消息 ID：
            <span className="font-mono">{testState.testMessageId}</span>，可在“发送记录”中查看详情。
          </p>
        ) : null}
      </div>

      {previewState.preview ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-1 text-sm font-semibold text-slate-800">预览</h2>
          <p className="mb-3 text-xs text-slate-500">
            主题：<span className="font-medium text-slate-700">{previewState.preview.subject}</span>
          </p>
          <iframe
            title="模板预览"
            sandbox=""
            srcDoc={previewState.preview.html}
            className="h-[420px] w-full rounded-lg border border-slate-200 bg-white"
          />
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-700">
              纯文本内容
            </summary>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              {previewState.preview.text}
            </pre>
          </details>
        </div>
      ) : null}
    </form>
  );
}
