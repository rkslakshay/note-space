import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

// Node 20 has no zlib.crc32 (added in 22.2).
const CRC_TABLE = Int32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = zlib.crc32 ?? ((buf, value = 0) => {
  let c = ~value;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
});

const UTF8_AND_DATA_DESCRIPTOR = 0x0808;
const DEFLATE = 8;
const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

function dosDateTime(d = new Date()) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Minimal streaming ZIP writer (standard ZIP, deflate): entries are compressed and written straight to
 * `out` with backpressure, so memory use doesn't grow with the size of the archive. Sizes follow each
 * entry in a data descriptor. Limited to 4 GiB and 65,535 entries (no ZIP64); exceeding that throws,
 * and an archive that is never finished has no central directory, so it can't pass as complete.
 */
export class ZipWriter {
  #out;
  #offset = 0;
  #entries = [];
  #stamp = dosDateTime();

  constructor(out) {
    this.#out = out;
  }

  async #write(buf) {
    const out = this.#out;
    if (out.destroyed) throw new Error('Connection closed');
    this.#offset += buf.length;
    if (this.#offset > MAX_BYTES) throw new Error('Archive exceeds the ZIP size limit');
    if (out.write(buf)) return;
    await new Promise((resolve, reject) => {
      const onDrain = () => { out.off('close', onClose); resolve(); };
      const onClose = () => { out.off('drain', onDrain); reject(new Error('Connection closed')); };
      out.once('drain', onDrain);
      out.once('close', onClose);
    });
  }

  // Adds one file; `source` is a readable stream or an iterable of Buffers. Returns its size.
  async add(name, source, { level = 6 } = {}) {
    if (this.#entries.length >= MAX_ENTRIES) throw new Error('Archive exceeds the ZIP entry limit');
    const nameBytes = Buffer.from(name, 'utf8');
    const offset = this.#offset;
    const { time, date } = this.#stamp;

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // version needed
    header.writeUInt16LE(UTF8_AND_DATA_DESCRIPTOR, 6);
    header.writeUInt16LE(DEFLATE, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt16LE(nameBytes.length, 26);
    await this.#write(Buffer.concat([header, nameBytes]));

    let crc = 0;
    let size = 0;
    let compressed = 0;
    const measure = new Transform({
      transform(chunk, _encoding, callback) {
        crc = crc32(chunk, crc);
        size += chunk.length;
        callback(null, chunk);
      },
    });
    await pipeline(source, measure, zlib.createDeflateRaw({ level }), async (deflated) => {
      for await (const chunk of deflated) {
        compressed += chunk.length;
        await this.#write(chunk);
      }
    });
    if (size > MAX_BYTES) throw new Error('File exceeds the ZIP size limit');

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(compressed, 8);
    descriptor.writeUInt32LE(size, 12);
    await this.#write(descriptor);

    this.#entries.push({ nameBytes, offset, crc, compressed, size, time, date });
    return size;
  }

  // Writes the central directory. Until this runs, the output is not a valid ZIP file.
  async finish() {
    const start = this.#offset;
    for (const e of this.#entries) {
      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE(20, 4); // version made by
      record.writeUInt16LE(20, 6); // version needed
      record.writeUInt16LE(UTF8_AND_DATA_DESCRIPTOR, 8);
      record.writeUInt16LE(DEFLATE, 10);
      record.writeUInt16LE(e.time, 12);
      record.writeUInt16LE(e.date, 14);
      record.writeUInt32LE(e.crc, 16);
      record.writeUInt32LE(e.compressed, 20);
      record.writeUInt32LE(e.size, 24);
      record.writeUInt16LE(e.nameBytes.length, 28);
      record.writeUInt32LE(e.offset, 42);
      await this.#write(Buffer.concat([record, e.nameBytes]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.#entries.length, 8);
    end.writeUInt16LE(this.#entries.length, 10);
    end.writeUInt32LE(this.#offset - start, 12);
    end.writeUInt32LE(start, 16);
    await this.#write(end);
  }
}
