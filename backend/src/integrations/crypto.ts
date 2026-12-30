import crypto from 'node:crypto';
import { config } from '../config.js';

/**
 * Derives a 256-bit key for encrypting external OAuth/App tokens at rest.
 * Set TOKEN_ENCRYPTION_KEY (recommended 32+ random bytes) in production.
 */
function deriveKey(secret?: string): Buffer {
  const source = secret || process.env.TOKEN_ENCRYPTION_KEY || config.jwtSecret;
  return crypto.createHash('sha256').update(source).digest();
}

/**
 * Encrypts a plaintext token with AES-256-GCM.
 * Returns `v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`.
 */
export function encryptToken(plaintext: string, secret?: string): string {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts an AES-256-GCM token produced by `encryptToken`.
 * Throws if the ciphertext or auth tag was tampered with.
 */
export function decryptToken(payload: string, secret?: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted token format');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const key = deriveKey(secret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Verifies GitHub webhook HMAC-SHA256 signature (`X-Hub-Signature-256`) using constant-time compare.
 */
export function verifyGithubWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
