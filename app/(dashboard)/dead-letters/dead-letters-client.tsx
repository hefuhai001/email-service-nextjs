"use client";

import { useActionState } from "react";
import { SubmitButton } from "../_components/submit-button";
import {
  purgeDlqAction,
  replayDeadLetterAction,
  type DeadLetterState,
} from "./actions";

export function ReplayButton({ id, canWrite }: { id: string; canWrite: boolean }) {
  const [state, action] = useActionState<DeadLetterState, FormData>(replayDeadLetterAction, {});
  if (!canWrite) return null;
  return (
    <div className="text-right">
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <SubmitButton pendingText="入队中…">重新入队</SubmitButton>
      </form>
      {state.error ? <p className="mt-1 text-[11px] text-rose-600">{state.error}</p> : null}
      {state.success ? <p className="mt-1 text-[11px] text-emerald-600">{state.success}</p> : null}
    </div>
  );
}

export function PurgeDlqButton({ canWrite, count }: { canWrite: boolean; count: number }) {
  const [state, action] = useActionState<DeadLetterState, FormData>(purgeDlqAction, {});
  if (!canWrite) return null;
  return (
    <div className="text-right">
      <form action={action}>
        <SubmitButton
          variant="danger"
          confirm={`确定要清空 RabbitMQ 死信队列中的 ${count} 条消息吗？数据库中的失败记录不会删除。`}
        >
          清空死信队列
        </SubmitButton>
      </form>
      {state.error ? <p className="mt-1 text-[11px] text-rose-600">{state.error}</p> : null}
      {state.success ? <p className="mt-1 text-[11px] text-emerald-600">{state.success}</p> : null}
    </div>
  );
}
