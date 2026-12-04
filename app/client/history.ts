import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GroupLabel, Sticker } from '../protocol/delivery.ts';

export type Message = {
  id: string;
  from: string;
  to: string;
  text: string;
  time: string;
  sequence: number;
  ciphertextPreview: string;
  kind?: 'text' | 'file' | 'sticker';
  group?: GroupLabel;
  recipients?: number;
  sticker?: Sticker;
  attachment?: { id: string; name: string; size: number };
};

const historyLimit = 300;
const attachmentBudget = 64 * 1024 * 1024;

export function openHistory(directory: string) {
  const db = new DatabaseSync(join(directory, 'chat.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, message TEXT NOT NULL, attachment BLOB)');
  const list = db.prepare('SELECT message FROM messages ORDER BY rowid');
  const insert = db.prepare('INSERT OR IGNORE INTO messages(id, message, attachment) VALUES (?, ?, ?)');
  const download = db.prepare('SELECT message, attachment FROM messages WHERE id = ? AND attachment IS NOT NULL');
  const prune = db.prepare(
    'DELETE FROM messages WHERE rowid IN (' +
    'SELECT rowid FROM (' +
    'SELECT rowid, row_number() OVER recent AS position, sum(coalesce(length(attachment), 0)) OVER recent AS bytes ' +
    'FROM messages WINDOW recent AS (ORDER BY rowid DESC)' +
    ') WHERE position > ? OR bytes > ?) RETURNING id',
  );
  return {
    messages(): Message[] {
      return (list.all() as { message: string }[]).map((row) => JSON.parse(row.message) as Message);
    },
    put(message: Message, attachment?: Buffer): string[] {
      db.exec('BEGIN');
      try {
        insert.run(message.id, JSON.stringify(message), attachment ?? null);
        const removed = (prune.all(historyLimit, attachmentBudget) as { id: string }[]).map((row) => row.id);
        db.exec('COMMIT');
        return removed;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    file(id: string) {
      const entry = download.get(id) as { message: string; attachment: Uint8Array } | undefined;
      if (!entry) return;
      const { attachment } = JSON.parse(entry.message) as Message;
      if (attachment) return { name: attachment.name, data: entry.attachment };
    },
    close: () => db.close(),
  };
}
