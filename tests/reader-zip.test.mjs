import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('src/reader-zip.js', 'utf8');
const createReaderZip = runInNewContext(source + '\ncreateReaderZip', { Blob, TextEncoder });

test('reader ZIP stores exact bytes in order with UTF-8 names, CRC32 and matching directory entries', async () => {
  const zip = createReaderZip();
  const images = [
    { name: '001.jpg', data: Buffer.from('ffd8ffa0123400ffd9', 'hex'), crc: 0xf8d61284 },
    { name: '第 2 张.png', data: Buffer.from('89504e470d0a1a0a', 'hex'), crc: 0x7a0709a4 },
    { name: '003.webp', data: Buffer.from('123456789'), crc: 0xcbf43926 },
  ];
  const scratch = new Uint8Array(32);
  for (const { name, data } of images) {
    scratch.set(data, 4);
    zip.add(name, scratch.subarray(4, 4 + data.length));
    scratch.fill(0);
  }

  const blob = zip.finish();
  assert.equal(blob.type, 'application/zip');
  const buf = Buffer.from(await blob.arrayBuffer());
  const end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  assert.equal(buf.readUInt16LE(end + 8), images.length);
  assert.equal(buf.readUInt16LE(end + 10), images.length);
  assert.equal(buf.readUInt16LE(end + 20), 0);
  const directory = buf.readUInt32LE(end + 16);
  assert.equal(directory + buf.readUInt32LE(end + 12), end);

  let file = 0, entry = directory;
  for (const { name, data, crc } of images) {
    const length = Buffer.byteLength(name);
    assert.equal(buf.readUInt32LE(file), 0x04034b50);
    assert.equal(buf.readUInt16LE(file + 6), 0x0800);
    assert.equal(buf.readUInt16LE(file + 8), 0);
    assert.equal(buf.readUInt32LE(file + 14), crc);
    assert.equal(buf.readUInt32LE(file + 18), data.length);
    assert.equal(buf.readUInt32LE(file + 22), data.length);
    assert.equal(buf.readUInt16LE(file + 26), length);
    assert.equal(buf.readUInt16LE(file + 28), 0);
    const start = file + 30 + length;
    assert.equal(buf.toString('utf8', file + 30, start), name);
    assert.deepEqual(buf.subarray(start, start + data.length), data);
    assert.equal(buf.readUInt32LE(entry), 0x02014b50);
    assert.equal(buf.readUInt32LE(entry + 42), file);
    assert.deepEqual(buf.subarray(entry + 6, entry + 32), buf.subarray(file + 4, file + 30));
    assert.equal(buf.toString('utf8', entry + 46, entry + 46 + length), name);
    file = start + data.length;
    entry += 46 + length;
  }
  assert.equal(file, directory);
  assert.equal(entry, end);
});

test('reader ZIP rejects overflow before adding an entry', async () => {
  const zip = createReaderZip();
  const bytes = new Uint8Array(1);
  assert.throws(() => zip.add('图'.repeat(22000), bytes), /文件名/);
  assert.throws(() => zip.add('001.jpg', bytes.buffer), /Uint8Array/);
  // 模拟接近 4 GiB 的字节长度，验证加上目录和文件头后的边界，无需实际分配大图。
  Object.defineProperty(bytes, 'byteLength', { value: 2 ** 32 - 100 });
  assert.throws(() => zip.add('001.jpg', bytes), /ZIP32/);
  const empty = Buffer.from(await zip.finish().arrayBuffer());
  assert.equal(empty.toString('hex'), '504b0506' + '00'.repeat(18));
});
