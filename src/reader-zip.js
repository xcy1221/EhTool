// 阅读图已经压缩，使用 ZIP 的 STORE 模式，逐张交给 Blob，避免在 JS 堆中拼接整本字节。
function createReaderZip() {
  const files = [], directory = [], encoder = new TextEncoder();
  let offset = 0, directorySize = 0;
  const now = new Date();
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const table = new Uint32Array(256);
  for (let i = 0; i < table.length; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    table[i] = value;
  }

  function add(name, bytes) {
    if (!ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1) throw new TypeError('图片数据应为 Uint8Array。');
    const filename = encoder.encode(name);
    if (!filename.length || filename.length > 0xffff) throw new Error('ZIP 文件名长度无效。');
    const size = bytes.byteLength;
    const nextOffset = offset + 30 + filename.length + size;
    const nextDirectorySize = directorySize + 46 + filename.length;
    if (files.length + 1 >= 0xffff || nextOffset + nextDirectorySize + 22 >= 0xffffffff) {
      throw new Error('画廊大小或图片数量超出 ZIP32 限制。');
    }

    let crc = 0xffffffff;
    for (let i = 0; i < size; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 0xff];
    const header = new DataView(new ArrayBuffer(30 + filename.length));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true); // UTF-8
    header.setUint16(10, time, true);
    header.setUint16(12, date, true);
    header.setUint32(14, ~crc, true);
    header.setUint32(18, size, true);
    header.setUint32(22, size, true);
    header.setUint16(26, filename.length, true);
    new Uint8Array(header.buffer, 30).set(filename);

    const entry = new DataView(new ArrayBuffer(46 + filename.length));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    // 从解压所需版本到额外字段长度，中央目录与本地文件头的 26 字节完全相同。
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(header.buffer, 4, 26));
    entry.setUint32(42, offset, true);
    new Uint8Array(entry.buffer, 46).set(filename);
    files.push(new Blob([header.buffer, bytes]));
    directory.push(entry.buffer);
    offset = nextOffset;
    directorySize = nextDirectorySize;
  }

  function finish() {
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...files, ...directory, end.buffer], { type: 'application/zip' });
  }
  return { add, finish };
}
