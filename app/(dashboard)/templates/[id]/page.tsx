import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDateTime } from "@/lib/display";
import { parseVariableDefs } from "@/lib/mailer/render";
import { CardSkeleton, PageHeader } from "../../_components/ui";
import { TemplateForm } from "../template-form";
import { PublishActions } from "./publish-actions";

export default function EditTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div>
      <Link href="/templates" className="text-xs font-medium text-sky-600 hover:text-sky-700">
        ← 返回模板列表
      </Link>
      <Suspense
        fallback={
          <div className="mt-4 space-y-4">
            <CardSkeleton className="h-24" />
            <CardSkeleton className="h-96" />
          </div>
        }
      >
        <EditTemplateContent params={params} />
      </Suspense>
    </div>
  );
}

async function EditTemplateContent({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const template = await prisma.template.findUnique({
    where: { id },
    include: { versions: { orderBy: { version: "desc" }, take: 5 } },
  });
  if (!template) notFound();

  const variables = parseVariableDefs(template.variables).map((def) => ({
    name: def.name,
    label: def.label ?? "",
    required: Boolean(def.required),
    defaultValue: def.defaultValue ?? "",
  }));
  const canWrite = user.role !== "VIEWER";

  return (
    <div className="mt-3 space-y-5">
      <PageHeader
        title={template.name}
        description={`模板 ID：${template.id}`}
        actions={
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${
              template.status === "PUBLISHED"
                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : "bg-amber-50 text-amber-700 ring-amber-200"
            }`}
          >
            {template.status === "PUBLISHED" ? "已发布" : "草稿"}
          </span>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
        <div className="text-xs text-slate-500">
          当前版本{" "}
          <span className="font-semibold text-slate-700">
            {template.currentVersion > 0 ? `v${template.currentVersion}` : "未发布"}
          </span>
          <span className="mx-2 text-slate-300">·</span>
          最近更新 {formatDateTime(template.updatedAt)}
          {template.versions.length > 0 ? (
            <>
              <span className="mx-2 text-slate-300">·</span>
              历史版本 {template.versions.map((version) => `v${version.version}`).join(" / ")}
            </>
          ) : null}
        </div>
        <PublishActions id={template.id} status={template.status} canWrite={canWrite} />
      </div>

      <TemplateForm
        canWrite={canWrite}
        template={{
          id: template.id,
          slug: template.slug,
          name: template.name,
          subject: template.subject,
          htmlBody: template.htmlBody,
          textBody: template.textBody,
          variables,
        }}
      />
    </div>
  );
}
