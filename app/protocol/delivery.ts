import { isChatUsername, readSecureFrame } from './chat-wire.ts';
import type { SecureFrame } from './chat-wire.ts';

export const fileSizeLimit = 5 * 1024 * 1024;
export const fileChunkSize = 24 * 1024;
export const deliveryPlaintextLimit = 36 * 1024;
export const deliveryCiphertextLimit = deliveryPlaintextLimit * 4 / 3;
export const deliveryRecipientLimit = 15;
export const deliverySocketLimit = (deliveryCiphertextLimit + 512) * deliveryRecipientLimit + 512;
export const groupIdPattern = /^[a-f0-9]{16}$/;
export const deliveryIdPattern = /^[a-f0-9]{32}$/;
export const stickers = ['wave', 'cheer', 'thanks', 'laugh', 'yay', 'heart', 'think', 'goodnight'] as const;

export type Sticker = (typeof stickers)[number];
export type GroupLabel = { id: string; name: string };
export type DeliveryGroup = GroupLabel & { members: string[] };
export type SealedMessage = Extract<SecureFrame, { kind: 'ciphertext' }>;
export type Delivery = { id: string; group?: string; packets: { to: string; frame: SealedMessage }[] };
type PartHeader = { id: string; group?: string };
export type MessagePart = PartHeader & (
  | { kind: 'text'; text: string }
  | { kind: 'sticker'; sticker: Sticker }
  | { kind: 'file'; name: string; size: number; index: number; data: string }
);

export function isSticker(value: unknown): value is Sticker {
  return typeof value === 'string' && stickers.some((sticker) => sticker === value);
}

export function attachmentName(value: string): string {
  const safe = value.replace(/[\p{Cc}\p{Cs}<>:"/\\|?*]/gu, '_').trim();
  const name = Array.from(safe).slice(0, 120).join('').trimEnd();
  return !name || name === '.' || name === '..' ? '文件' : name;
}

export function fileChunkCount(size: number): number {
  return Math.max(1, Math.ceil(size / fileChunkSize));
}

export function readDelivery(value: unknown): Delivery | undefined {
  if (!value || typeof value !== 'object') return;
  const { id, group, packets } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !deliveryIdPattern.test(id) ||
      (group !== undefined && (typeof group !== 'string' || !groupIdPattern.test(group))) ||
      !Array.isArray(packets) || packets.length < 1 || packets.length > (group ? deliveryRecipientLimit : 1)) return;
  const recipients = new Set<string>();
  const parsed: Delivery['packets'] = [];
  for (const packet of packets) {
    const to = packet?.to;
    if (!isChatUsername(to) || recipients.has(to)) return;
    const frame = readSecureFrame(packet?.frame, deliveryCiphertextLimit);
    if (frame?.kind !== 'ciphertext') return;
    recipients.add(to);
    parsed.push({ to, frame });
  }
  return { id, group, packets: parsed };
}

export function readMessagePart(text: string, group: string | undefined): MessagePart | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const part = value as Record<string, unknown>;
    const { id, kind } = part;
    if (typeof id !== 'string' || !deliveryIdPattern.test(id) || part.group !== group) return;
    const header = { id, group };
    if (kind === 'text' && typeof part.text === 'string' && part.text.trim() && part.text.length <= 1000) {
      return { ...header, kind, text: part.text };
    }
    if (kind === 'sticker' && isSticker(part.sticker)) return { ...header, kind, sticker: part.sticker };
    if (kind !== 'file') return;
    const { name, size, index, data } = part;
    if (typeof name !== 'string' || attachmentName(name) !== name ||
        typeof size !== 'number' || !Number.isInteger(size) || size < 0 || size > fileSizeLimit ||
        typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= fileChunkCount(size) ||
        typeof data !== 'string' || !/^[A-Za-z0-9_-]*$/.test(data)) return;
    const expected = Math.min(fileChunkSize, size - fileChunkSize * index);
    if (data.length !== Math.ceil(expected * 4 / 3) || Buffer.from(data, 'base64url').length !== expected) return;
    return { ...header, kind, name, size, index, data };
  } catch {
    return;
  }
}
