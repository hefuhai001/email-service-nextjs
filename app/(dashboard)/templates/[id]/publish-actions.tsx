"use client";

import { useActionState } from "react";
import { SubmitButton } from "../../_components/submit-button";
import {
  deleteTemplateAction,
  publishTemplateAction,
  unpublishTemplateAction,
  type TemplateFormState,
} from "../actions";

export function PublishActions({
  id,
  status,
  canWrite,
}: {
  id: string;
  status: string;
  canWrite: boolean;
}) {
  const [publishState, publishAction] = useActionState<TemplateFormState, FormData>(
    publishTemplateAction,
    {},
  );
  const [unpublishState, unpublishAction] = useActionState<TemplateFormState, FormData>(
    unpublishTemplateAction,
    {},
  );
  const [deleteState, deleteAction] = useActionState<TemplateFormState, FormData>(
    deleteTemplateAction,
    {},
  );

  if (!canWrite) return null;

  const error = [publishState, unpublishState, deleteState].find((state) => state.error)?.error;
  const success = [publishState, unpublishState, deleteState].find(
    (state) => state.success,
  )?.success;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {status === "PUBLISHED" ? (
          <form action={unpublishAction}>
            <input type="hidden" name="id" value={id} />
            <SubmitButton variant="secondary">转为草稿</SubmitButton>
          </form>
        ) : (
          <form action={publishAction}>
            <input type="hidden" name="id" value={id} />
            <SubmitButton pendingText="发布中…">发布模板</SubmitButton>
          </form>
        )}
        <form action={deleteAction}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton variant="danger" confirm="确定要删除这个模板吗？删除后无法恢复。">
            删除模板
          </SubmitButton>
        </form>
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
