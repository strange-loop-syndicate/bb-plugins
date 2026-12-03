import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export type Access = 'limited' | 'full';
export type Account = { id: string; email: string; access: Access; refreshToken: string; clientId: string };

export class Accounts {
  private path: string;
  private entries: Account[];

  constructor(directory: string) {
    this.path = join(directory, 'accounts.json');
    try {
      this.entries = JSON.parse(readFileSync(this.path, 'utf8'));
      if (!Array.isArray(this.entries)) throw new Error('Invalid account store.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      this.entries = [];
    }
  }

  list() {
    return this.entries.map(({ id, email, access }) => ({ id, email, access }));
  }

  select(selector?: string) {
    if (!selector) {
      if (this.entries.length === 1) return this.entries[0];
      if (!this.entries.length) throw new Error('Connect a Google account in plugin settings.');
      throw new Error('Choose an account by ID or email.');
    }
    const match = this.entries.find(a => a.id === selector || a.email.toLowerCase() === selector.toLowerCase());
    if (!match) throw new Error('Unknown account. List connected accounts first.');
    return match;
  }

  save(account: Account) {
    this.commit([...this.entries.filter(a => a.id !== account.id), account]);
  }

  remove(id: string) {
    this.commit(this.entries.filter(a => a.id !== id));
  }

  private commit(entries: Account[]) {
    const temp = this.path + '.' + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(entries), { flag: 'wx', mode: 0o600 });
      renameSync(temp, this.path);
      this.entries = entries;
    } finally {
      rmSync(temp, { force: true });
    }
  }
}
