"use client";

import { useActionState, useState } from "react";
import { SubmitButton } from "../_components/submit-button";
import { createApiKeyAction, revokeApiKeyAction, type ApiKeyState } from "./actions";

export function CreateApiKeyForm({ canWrite }: { canWrite: boolean }) {
  const [state, action, pending] = useActionState<ApiKeyState, FormData>(createApiKeyAction, {});
  const [copied, setCopied] = useState(false);

  async function copyKey() {
    if (!state.createdKey) return;
    try {
      await navigator.clipboard.writeText(state.createdKey.plaintext);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-4">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <div className="min-w-52 flex-1">
          <label htmlFor="key-name" className="mb-1.5 block text-sm font-medium text-slate-700">
            Key 名称
          </label>
          <input
            id="key-name"
            name="name"
            required
            disabled={!canWrite}
            placeholder="例如：订单系统"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50"
          />
        </div>
        <div>
          <label htmlFor="key-expires" className="mb-1.5 block text-sm font-medium text-slate-700">
            有效期（天）
          </label>
          <input
            id="key-expires"
            name="expiresInDays"
            type="number"
            min={0}
            max={3650}
            defaultValue={0}
            disabled={!canWrite}
            className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50"
          />
        </div>
        <button
          type="submit"
          disabled={!canWrite || pending}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
        >
          {pending ? "创建中…" : "创建 API Key"}
        </button>
      </form>
      <p className="text-xs text-slate-400">有效期填 0 表示永不过期</p>

      {state.error ? (
        <p className="rounded-lg bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 ring-1 ring-rose-100">
          {state.error}
        </p>
      ) : null}

      {state.createdKey ? (
        <div className="rounded-lg bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-sm font-medium text-emerald-800">{state.success}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <code className="flex-1 break-all rounded-lg border border-emerald-200 bg-white px-3 py-2 font-mono text-xs text-slate-800">
              {state.createdKey.plaintext}
            </code>
            <button
              type="button"
              onClick={copyKey}
              className="rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
            >
              {copied ? "已复制" : "复制"}
            </button>
          </div>
          <p className="mt-2 text-xs text-emerald-700">
            关闭或刷新页面后将无法再次查看该 Key，请妥善保存。
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function RevokeKeyButton({ id, canWrite }: { id: string; canWrite: boolean }) {
  const [state, action] = useActionState<ApiKeyState, FormData>(revokeApiKeyAction, {});
  if (!canWrite) return null;
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton variant="danger" confirm="吊销后使用该 Key 的请求将立即失败，确定继续吗？">
        吊销
      </SubmitButton>
      {state.error ? <p className="mt-1 text-[11px] text-rose-600">{state.error}</p> : null}
    </form>
  );
}
