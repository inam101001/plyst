// Reads the two kinds of ZIP a person hands plyst: a Word file and LinkedIn's data export.
import { inflateRawSync } from "node:zlib";

/** More than any CV or export needs; a file that unpacks to more is refused. */
const MOST = 50 * 1024 * 1024;

export function unzip(bytes: Buffer): Map<string, () => Buffer> {
  // The list of files stands at the end, followed by a comment of at most 65,535 bytes.
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 22 - 0xffff && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new Error("Not a ZIP file");
  const files = new Map<string, () => Buffer>();
  let at = bytes.readUInt32LE(end + 16);
  let total = 0;
  for (let n = bytes.readUInt16LE(end + 10); n > 0; n--) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) throw new Error("Damaged ZIP file");
    const locked = bytes.readUInt16LE(at + 8) & 1;
    const method = bytes.readUInt16LE(at + 10);
    const packed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    files.set(name, () => {
      total += size;
      if (locked || total > MOST || (method !== 0 && method !== 8)) throw new Error("plyst does not unpack this file");
      // The header before each file has its own lengths, which can differ from the list's.
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const data = bytes.subarray(start, start + packed);
      return method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: MOST });
    });
  }
  return files;
}
