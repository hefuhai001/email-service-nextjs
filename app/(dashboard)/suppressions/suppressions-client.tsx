"use client";

import { useActionState } from "react";
import { SubmitButton } from "../_components/submit-button";
import {
  addSuppressionAction,
  deleteSuppressionAction,
  type SuppressionState,
} from "./actions";

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-500";

export function AddSuppressionForm({ canWrite }: { canWrite: boolean }) {
  const [state, action, pending] = useActionState<SuppressionState, FormData>(
    addSuppressionAction,
    {},
  );

  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="suppression-email" className="mb-1.5 block text-sm font-medium text-slate-700">
            邮箱地址
          </label>
          <input
            id="suppression-email"
            name="email"
            type="email"
            required
            disabled={!canWrite}
            placeholder="user@example.com"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="suppression-reason" className="mb-1.5 block text-sm font-medium text-slate-700">
            原因
          </label>
          <select
            id="suppression-reason"
            name="reason"
            disabled={!canWrite}
            defaultValue="MANUAL"
            className={inputClass}
          >
            <option value="MANUAL">手动添加</option>
            <option value="BOUNCE">退信</option>
            <option value="COMPLAINT">投诉</option>
          </select>
        </div>
        <div className="min-w-44 flex-1">
          <label htmlFor="suppression-note" className="mb-1.5 block text-sm font-medium text-slate-700">
            备注（可选）
          </label>
          <input
            id="suppression-note"
            name="note"
            disabled={!canWrite}
            placeholder="例如：用户要求退订"
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          disabled={!canWrite || pending}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
        >
          {pending ? "添加中…" : "添加"}
        </button>
      </form>
      {state.error ? (
        <p className="rounded-lg bg-rose-50 px-3.5 py-2 text-xs text-rose-700 ring-1 ring-rose-100">
          {state.error}
        </p>
      ) : null}
      {state.success ? (
        <p className="rounded-lg bg-emerald-50 px-3.5 py-2 text-xs text-emerald-700 ring-1 ring-emerald-100">
          {state.success}
        </p>
      ) : null}
    </div>
  );
}

export function DeleteSuppressionButton({
  id,
  canWrite,
}: {
  id: string;
  canWrite: boolean;
}) {
  const [state, action] = useActionState<SuppressionState, FormData>(
    deleteSuppressionAction,
    {},
  );
  if (!canWrite) return null;
  return (
    <div className="text-right">
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <SubmitButton variant="danger" confirm="移出后该邮箱可以再次收到邮件，确定吗？">
          移除
        </SubmitButton>
      </form>
      {state.error ? <p className="mt-1 text-[11px] text-rose-600">{state.error}</p> : null}
    </div>
  );
}
