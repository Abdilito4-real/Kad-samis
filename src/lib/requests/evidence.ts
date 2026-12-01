import type { SupabaseClient } from "@supabase/supabase-js";
import type { RequestWorkflowDatabase } from "@/lib/requests/workflowClient";

export const REQUEST_EVIDENCE_BUCKET = "request-evidence";
export const MAX_REQUEST_EVIDENCE_FILES = 8;
export const MAX_REQUEST_EVIDENCE_FILE_SIZE = 10 * 1024 * 1024;
const MAX_REQUEST_EVIDENCE_TOTAL_SIZE = 40 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export interface RequestEvidence {
  path: string;
  name: string;
  type: string;
  size: number;
  signedUrl?: string;
}

type EvidenceStorageClient = Pick<SupabaseClient<RequestWorkflowDatabase>, "storage">;

export function validateRequestEvidence(files: File[]) {
  if (files.length > MAX_REQUEST_EVIDENCE_FILES) {
    throw new Error(`Attach no more than ${MAX_REQUEST_EVIDENCE_FILES} files.`);
  }

  const totalSize = files.reduce((total, file) => total + file.size, 0);
  if (totalSize > MAX_REQUEST_EVIDENCE_TOTAL_SIZE) {
    throw new Error("The combined attachment size must not exceed 40 MB.");
  }

  for (const file of files) {
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      throw new Error(`File type is not allowed: ${file.name}`);
    }
    if (file.size > MAX_REQUEST_EVIDENCE_FILE_SIZE) {
      throw new Error(`Each attachment must be 10 MB or smaller: ${file.name}`);
    }
  }
}

export async function uploadRequestEvidence(
  client: EvidenceStorageClient,
  requestId: string,
  files: File[],
): Promise<RequestEvidence[]> {
  validateRequestEvidence(files);
  const uploaded: RequestEvidence[] = [];

  try {
    for (const file of files) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "attachment";
      const path = `${requestId}/${crypto.randomUUID()}-${safeName}`;
      const { error } = await client.storage
        .from(REQUEST_EVIDENCE_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });

      if (error) throw new Error(`Unable to upload ${file.name}: ${error.message}`);
      uploaded.push({ path, name: file.name, type: file.type, size: file.size });
    }
  } catch (error) {
    if (uploaded.length) {
      const { error: cleanupError } = await client.storage
        .from(REQUEST_EVIDENCE_BUCKET)
        .remove(uploaded.map((file) => file.path));
      if (cleanupError) {
        console.error("Request evidence cleanup failed", cleanupError);
      }
    }
    throw error;
  }

  return uploaded;
}

export async function removeRequestEvidence(
  client: EvidenceStorageClient,
  files: RequestEvidence[],
) {
  if (!files.length) return;
  const { error } = await client.storage
    .from(REQUEST_EVIDENCE_BUCKET)
    .remove(files.map((file) => file.path));
  if (error) {
    console.error("Request evidence cleanup failed", error);
  }
}

export async function signRequestEvidence(
  client: EvidenceStorageClient,
  files: RequestEvidence[],
): Promise<RequestEvidence[]> {
  return Promise.all(files.map(async (file) => {
    const { data, error } = await client.storage
      .from(REQUEST_EVIDENCE_BUCKET)
      .createSignedUrl(file.path, 60 * 60);
    if (error) throw new Error(`Unable to create an attachment link: ${error.message}`);
    return { ...file, signedUrl: data.signedUrl };
  }));
}
