"use client";

import { useActionState } from "react";
import { SubmitButton } from "../../_components/submit-button";
import {
  cancelMessageAction,
  replayMessageAction,
  resendMessageAction,
  type ActionState,
} from "../actions";

export function MessageActions({
  id,
  cancellable,
  canReplay,
}: {
  id: string;
  cancellable: boolean;
  canReplay: boolean;
}) {
  const [resendState, resendAction] = useActionState<ActionState, FormData>(
    resendMessageAction,
    {},
  );
  const [cancelState, cancelAction] = useActionState<ActionState, FormData>(
    cancelMessageAction,
    {},
  );
  const [replayState, replayAction] = useActionState<ActionState, FormData>(
    replayMessageAction,
    {},
  );

  const states = [resendState, cancelState, replayState];
  const error = states.find((state) => state.error)?.error;
  const success = states.find((state) => state.success)?.success;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <form action={resendAction}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton variant="secondary">重新发送</SubmitButton>
        </form>
        {cancellable ? (
          <form action={cancelAction}>
            <input type="hidden" name="id" value={id} />
            <SubmitButton variant="danger" confirm="确定要取消这封邮件的发送吗？">
              取消发送
            </SubmitButton>
          </form>
        ) : null}
        {canReplay ? (
          <form action={replayAction}>
            <input type="hidden" name="id" value={id} />
            <SubmitButton>重新入队</SubmitButton>
          </form>
        ) : null}
      </div>
      {error ? (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-100">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 ring-1 ring-emerald-100">
          {success}
        </p>
      ) : null}
    </div>
  );
}
