/**
 * Phase 9C: Daily-use helpers — @mentions, notifications, and file attachment upload guards.
 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

/**
 * Extracts unique lowercase @mention handles from comment text.
 */
export function extractMentions(commentBody: string): string[] {
  const matches = commentBody.matchAll(/@([a-zA-Z0-9._-]{2,40})/g);
  const unique = new Set<string>();
  for (const m of matches) unique.add(m[1].toLowerCase());
  return Array.from(unique);
}

/**
 * Validates file attachment upload metadata and forces server-owned `avScanStatus: 'pending'`.
 */
export function validateFileAttachmentUpload(params: {
  sizeBytes: number;
  mimeType: string;
}): { ok: true; avScanStatus: 'pending' } | { ok: false; error: string; message: string } {
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0 || params.sizeBytes > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      error: 'file_too_large',
      message: `Attachment size must be between 1 byte and ${MAX_ATTACHMENT_BYTES} bytes.`,
    };
  }
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(params.mimeType.toLowerCase())) {
    return {
      ok: false,
      error: 'unsupported_file_type',
      message: `File type "${params.mimeType}" is not permitted.`,
    };
  }
  // Clients can NEVER mark an uploaded file as 'clean' — AV worker updates it asynchronously.
  return { ok: true, avScanStatus: 'pending' };
}
