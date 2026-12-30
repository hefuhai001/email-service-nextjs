export const STATUS_LABELS: Record<string, string> = {
  SCHEDULED: "定时待发",
  PENDING: "待入队",
  QUEUED: "队列中",
  SENDING: "发送中",
  SENT: "已发送",
  DELIVERED: "已送达",
  BOUNCED: "已退信",
  FAILED: "发送失败",
  CANCELLED: "已取消",
};

export const EVENT_LABELS: Record<string, string> = {
  created: "创建邮件",
  scheduled: "设置定时",
  queued: "进入队列",
  retry: "发送失败，等待重试",
  sent: "SMTP 已接受",
  delivered: "确认送达",
  bounced: "退信",
  complained: "投诉",
  failed: "发送失败",
  cancelled: "已取消",
  replayed: "重新入队",
};

export const STATUS_STYLES: Record<string, string> = {
  SCHEDULED: "bg-violet-50 text-violet-700 ring-violet-200",
  PENDING: "bg-amber-50 text-amber-700 ring-amber-200",
  QUEUED: "bg-sky-50 text-sky-700 ring-sky-200",
  SENDING: "bg-sky-50 text-sky-700 ring-sky-200",
  SENT: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  DELIVERED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  BOUNCED: "bg-rose-50 text-rose-700 ring-rose-200",
  FAILED: "bg-rose-50 text-rose-700 ring-rose-200",
  CANCELLED: "bg-slate-100 text-slate-600 ring-slate-200",
};

export const EMAIL_STATUSES = [
  "SCHEDULED",
  "PENDING",
  "QUEUED",
  "SENDING",
  "SENT",
  "DELIVERED",
  "BOUNCED",
  "FAILED",
  "CANCELLED",
] as const;

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRecipients(value: unknown): string {
  if (!Array.isArray(value)) return "—";
  return value.filter((item): item is string => typeof item === "string").join(", ");
}

export function truncate(value: string, max = 60): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}
