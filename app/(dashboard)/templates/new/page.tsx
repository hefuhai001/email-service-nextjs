import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { CardSkeleton, PageHeader } from "../../_components/ui";
import { TemplateForm } from "../template-form";

export default function NewTemplatePage() {
  return (
    <div>
      <Link href="/templates" className="text-xs font-medium text-sky-600 hover:text-sky-700">
        ← 返回模板列表
      </Link>
      <div className="mt-2">
        <PageHeader title="新建模板" description="创建后可预览、发送测试邮件并发布" />
      </div>
      <Suspense fallback={<CardSkeleton className="h-96" />}>
        <NewTemplateContent />
      </Suspense>
    </div>
  );
}

async function NewTemplateContent() {
  const user = await requireUser();
  return <TemplateForm canWrite={user.role !== "VIEWER"} />;
}
