// The two copies from your own computer, here for as long as their audit takes, one hour at the most. Then they are gone again.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Reader, ZipReader, configure } from '@zip.js/zip.js';

configure({ useWebWorkers: false });
const here = {}; // app and agent: { path, size, dir, timer }
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const drop = async (part) => { const x = here[part]; delete here[part]; if (x) { clearTimeout(x.timer); await rm(x.dir, { recursive: true, force: true }); } };
export const dropCopies = () => Promise.all(Object.keys(here).map(drop));
export const copiesHere = () => ({ app: here.app || null, agent: here.agent || null });

/** Takes one in. Its first letters say which of the two it is: a name can be anything after a second download. */
export async function takeCopy(stream) {
  const dir = await mkdtemp(join(tmpdir(), 'tr-own-copy-')); const path = join(dir, 'copy');
  try {
    await pipeline(stream, createWriteStream(path));
    const f = await open(path); const head = Buffer.alloc(24); await f.read(head, 0, 24, 0); await f.close();
    const part = (head[0] === 0x1f && head[1] === 0x8b) || head.toString().startsWith('{"total_recall_backup"') ? 'app' : head.toString('latin1').startsWith('PK') ? 'agent' : null;
    if (!part) throw bad('That is not one of your two copies. The one of your app ends in .gz, the one of your agent in .zip.');
    await drop(part); const { size } = await stat(path); const timer = setTimeout(() => drop(part), 3600_000); timer.unref(); here[part] = { path, size, dir, timer };
    return { part, size };
  } catch (err) { await rm(dir, { recursive: true, force: true }); throw err; }
}
export const readCopy = (copy) => createReadStream(copy.path);

/** A zip on the disk, read piece by piece. A copy can grow bigger than the memory your app has. */
class FromDisk extends Reader {
  constructor(file, size) { super(); this.file = file; this.size = size; }
  async readUint8Array(at, length) { const { buffer, bytesRead } = await this.file.read(new Uint8Array(length), 0, length, at); return buffer.subarray(0, bytesRead); }
}
/** Every file in your agent's copy, read to its end and held against its own checksum. Nothing of it is kept. */
export async function openAgentCopy(copy) {
  const file = await open(copy.path); const zip = new ZipReader(new FromDisk(file, copy.size), { checkSignature: true }); const names = [];
  try {
    for (const e of await zip.getEntries()) { if (e.directory) continue; await e.getData(new WritableStream({ write() {} })); names.push(e.filename); }
  } catch { throw bad(`It is damaged${names.length ? ` after ${names.length} files` : ''}.`); } finally { await zip.close().catch(() => {}); await file.close(); }
  return names;
}
