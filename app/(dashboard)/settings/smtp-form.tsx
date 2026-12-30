"use client";

import { useActionState } from "react";
import {
  saveSmtpSettingsAction,
  sendTestEmailAction,
  testSmtpConnectionAction,
  type SettingsState,
} from "./actions";

export interface SmtpFormInitial {
  host: string;
  port: number;
  security: "SSL_TLS" | "STARTTLS" | "NONE";
  username: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  hasPassword: boolean;
}

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-500";

export function SmtpForm({
  initial,
  canWrite,
}: {
  initial: SmtpFormInitial;
  canWrite: boolean;
}) {
  const [saveState, saveAction, savePending] = useActionState<SettingsState, FormData>(
    saveSmtpSettingsAction,
    {},
  );
  const [testState, testAction, testPending] = useActionState<SettingsState, FormData>(
    testSmtpConnectionAction,
    {},
  );
  const [sendTestState, sendTestAction, sendTestPending] = useActionState<
    SettingsState,
    FormData
  >(sendTestEmailAction, {});

  const error = saveState.error ?? testState.error ?? sendTestState.error;
  const success = saveState.success ?? testState.success ?? sendTestState.success;

  return (
    <form action={saveAction} className="space-y-5">
      {!canWrite ? (
        <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-xs text-amber-700 ring-1 ring-amber-100">
          当前账号为只读角色，无法修改 SMTP 配置。
        </p>
      ) : null}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-sm font-semibold text-slate-800">SMTP 服务器</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="host" className="mb-1.5 block text-sm font-medium text-slate-700">
              SMTP 服务器 <span className="text-rose-500">*</span>
            </label>
            <input
              id="host"
              name="host"
              required
              disabled={!canWrite}
              defaultValue={initial.host}
              placeholder="例如：smtp.qq.com"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="port" className="mb-1.5 block text-sm font-medium text-slate-700">
              SMTP 端口 <span className="text-rose-500">*</span>
            </label>
            <input
              id="port"
              name="port"
              type="number"
              required
              min={1}
              max={65535}
              disabled={!canWrite}
              defaultValue={initial.port}
              placeholder="465 / 587"
              className={inputClass}
            />
          </div>
        </div>

        <div className="mt-4">
          <span className="mb-1.5 block text-sm font-medium text-slate-700">SSL/TLS 加密</span>
          <div className="space-y-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-slate-700 hover:bg-slate-50">
              <input
                type="radio"
                name="security"
                value="SSL_TLS"
                disabled={!canWrite}
                defaultChecked={initial.security === "SSL_TLS"}
                className="mt-0.5 h-4 w-4 border-slate-300 text-sky-600"
              />
              <span>
                启用 SSL/TLS
                <span className="ml-1.5 text-xs text-slate-400">（常用 465 端口）</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-slate-700 hover:bg-slate-50">
              <input
                type="radio"
                name="security"
                value="STARTTLS"
                disabled={!canWrite}
                defaultChecked={initial.security === "STARTTLS"}
                className="mt-0.5 h-4 w-4 border-slate-300 text-sky-600"
              />
              <span>
                关闭，使用 STARTTLS
                <span className="ml-1.5 text-xs text-slate-400">（常用 587 端口）</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-slate-700 hover:bg-slate-50">
              <input
                type="radio"
                name="security"
                value="NONE"
                disabled={!canWrite}
                defaultChecked={initial.security === "NONE"}
                className="mt-0.5 h-4 w-4 border-slate-300 text-sky-600"
              />
              <span>
                不加密
                <span className="ml-1.5 text-xs text-slate-400">（仅用于本地测试 / Mailpit）</span>
              </span>
            </label>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-slate-700">
              邮箱账号
            </label>
            <input
              id="username"
              name="username"
              disabled={!canWrite}
              defaultValue={initial.username}
              placeholder="例如：noreply@example.com"
              autoComplete="off"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-700">
              邮箱密码 / 授权码
            </label>
            <input
              id="password"
              name="password"
              type="password"
              disabled={!canWrite}
              placeholder={initial.hasPassword ? "已配置，留空表示保持不变" : "请输入密码或授权码"}
              autoComplete="new-password"
              className={inputClass}
            />
            <p className="mt-1 text-[11px] text-slate-400">
              密码使用 AES-256-GCM 加密后保存在数据库中，不会明文展示
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-sm font-semibold text-slate-800">发件邮箱</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="fromName" className="mb-1.5 block text-sm font-medium text-slate-700">
              发件人名称 <span className="text-rose-500">*</span>
            </label>
            <input
              id="fromName"
              name="fromName"
              required
              disabled={!canWrite}
              defaultValue={initial.fromName}
              placeholder="例如：Email Service"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="fromEmail" className="mb-1.5 block text-sm font-medium text-slate-700">
              发件邮箱 <span className="text-rose-500">*</span>
            </label>
            <input
              id="fromEmail"
              name="fromEmail"
              type="email"
              required
              disabled={!canWrite}
              defaultValue={initial.fromEmail}
              placeholder="例如：noreply@example.com"
              className={inputClass}
            />
            <p className="mt-1 text-[11px] text-slate-400">
              通常需与上方邮箱账号一致，否则邮件服务商可能拒绝发信
            </p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="replyTo" className="mb-1.5 block text-sm font-medium text-slate-700">
              回复地址（Reply-To，可选）
            </label>
            <input
              id="replyTo"
              name="replyTo"
              type="email"
              disabled={!canWrite}
              defaultValue={initial.replyTo}
              placeholder="例如：support@example.com"
              className={inputClass}
            />
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-1 text-sm font-semibold text-slate-800">发送测试邮件</h2>
        <p className="mb-3 text-xs text-slate-500">
          使用上方填写的 SMTP 服务器、端口与 SSL/TLS 加密方式立即发送一封测试邮件，并返回真实发送结果（无需先保存）
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <label htmlFor="testRecipient" className="mb-1.5 block text-sm font-medium text-slate-700">
              测试收件人邮箱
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
          <button
            type="submit"
            formAction={sendTestAction}
            disabled={!canWrite || sendTestPending}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
          >
            {sendTestPending ? "发送中…" : "发送测试邮件"}
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 ring-1 ring-rose-100">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700 ring-1 ring-emerald-100">
          {success}
        </p>
      ) : null}

      {canWrite ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={savePending}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
          >
            {savePending ? "保存中…" : "保存设置"}
          </button>
          <button
            type="submit"
            formAction={testAction}
            disabled={testPending}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60"
          >
            {testPending ? "测试中…" : "测试 SMTP 连接"}
          </button>
        </div>
      ) : null}
    </form>
  );
}
