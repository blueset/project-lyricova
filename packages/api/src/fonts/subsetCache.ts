import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import pLimit from "p-limit";

const MiB = 1024 * 1024;

class ByteLru<T extends { byteLength: number }> {
  private readonly entries = new Map<string, T>();
  private size = 0;

  constructor(private readonly limit: number) {}

  get(key: string) {
    const value = this.entries.get(key);
    if (value) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: string, value: T): string[] {
    this.size -= this.entries.get(key)?.byteLength ?? 0;
    this.entries.delete(key);
    this.entries.set(key, value);
    this.size += value.byteLength;
    const evicted: string[] = [];
    for (const [oldest, entry] of this.entries) {
      if (this.size <= this.limit) break;
      this.entries.delete(oldest);
      this.size -= entry.byteLength;
      evicted.push(oldest);
    }
    return evicted;
  }
}

export class SubsetBusyError extends Error {}

export class SubsetCache {
  private readonly memory: ByteLru<Buffer>;
  private readonly disk: ByteLru<{ byteLength: number }>;
  private readonly pending = new Map<string, Promise<Buffer>>();
  private readonly jobs = pLimit(2);
  private readonly io = pLimit(1);
  private initialized = false;

  constructor(
    private readonly directory = process.env.FONT_SUBSET_CACHE_DIR ||
      join(
        process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
        "lyricova",
        "font-subsets",
      ),
    memoryLimit = 64 * MiB,
    diskLimit = 1024 * MiB,
  ) {
    this.memory = new ByteLru(memoryLimit);
    this.disk = new ByteLru(diskLimit);
  }

  private async index(key: string, byteLength: number) {
    for (const file of this.disk.set(key, { byteLength })) {
      await rm(join(this.directory, file), { force: true });
    }
  }

  private async initialize() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const files = [];
    for (const name of await readdir(this.directory)) {
      if (!/^[a-f0-9]{64}\.sfnt$/.test(name)) continue;
      const { size, mtimeMs } = await stat(join(this.directory, name));
      files.push({ name, size, mtimeMs });
    }
    for (const file of files.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      await this.index(file.name, file.size);
    }
    this.initialized = true;
  }

  private async load(key: string, generate: () => Promise<Buffer>) {
    const path = join(this.directory, key);
    const cached = await this.io(async () => {
      if (!this.initialized) await this.initialize();
      const entry = this.disk.get(key);
      if (!entry) return;
      const bytes = await readFile(path);
      if (!bytes.length || bytes.length !== entry.byteLength) {
        throw new Error("Invalid stored font subset size");
      }
      const now = new Date();
      await utimes(path, now, now);
      return bytes;
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT")
        console.warn("Cannot read cached font subset", error);
    });
    if (cached) return cached;

    const bytes = await generate();
    await this.io(async () => {
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
        await rename(temp, path);
        await this.index(key, bytes.byteLength);
      } finally {
        await rm(temp, { force: true });
      }
    }).catch((error) => console.warn("Cannot persist font subset", error));
    return bytes;
  }

  async get(digest: string, generate: () => Promise<Buffer>): Promise<Buffer> {
    const key = `${digest}.sfnt`;
    const cached = this.memory.get(key);
    if (cached) {
      this.disk.get(key);
      return cached;
    }
    const pending = this.pending.get(key);
    if (pending) return pending;
    if (this.pending.size >= 32)
      throw new SubsetBusyError("Font subset queue full");
    const job = this.jobs(() => this.load(key, generate));
    this.pending.set(key, job);
    try {
      const bytes = await job;
      this.memory.set(key, bytes);
      return bytes;
    } finally {
      this.pending.delete(key);
    }
  }
}
