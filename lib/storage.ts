import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getEnv } from "@/lib/env";

export interface StoredAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  storageKey: string;
}

export function storageRoot(): string {
  const dir = getEnv().STORAGE_DIR;
  return path.isAbsolute(dir) ? dir : path.resolve(process.cwd(), dir);
}

export async function saveAttachment(params: {
  messageId: string;
  attachmentId: string;
  filename: string;
  contentType: string;
  content: Buffer;
}): Promise<StoredAttachment> {
  const { messageId, attachmentId, filename, contentType, content } = params;
  const storageKey = path.posix.join("attachments", messageId, attachmentId);
  const fullPath = path.join(storageRoot(), "attachments", messageId, attachmentId);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, content);
  return {
    id: attachmentId,
    filename,
    contentType,
    size: content.length,
    storageKey,
  };
}

export async function readAttachment(storageKey: string): Promise<Buffer> {
  const root = storageRoot();
  const fullPath = path.resolve(root, storageKey);
  if (!fullPath.startsWith(root + path.sep)) {
    throw new Error("Invalid attachment storage key");
  }
  return readFile(fullPath);
}

export async function deleteAttachment(storageKey: string): Promise<void> {
  const root = storageRoot();
  const fullPath = path.resolve(root, storageKey);
  if (!fullPath.startsWith(root + path.sep)) {
    throw new Error("Invalid attachment storage key");
  }
  await rm(fullPath, { force: true });
}

export function parseStoredAttachments(raw: unknown): StoredAttachment[] {
  if (!Array.isArray(raw)) return [];
  const result: StoredAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.id === "string" &&
      typeof obj.filename === "string" &&
      typeof obj.contentType === "string" &&
      typeof obj.size === "number" &&
      typeof obj.storageKey === "string"
    ) {
      result.push({
        id: obj.id,
        filename: obj.filename,
        contentType: obj.contentType,
        size: obj.size,
        storageKey: obj.storageKey,
      });
    }
  }
  return result;
}
