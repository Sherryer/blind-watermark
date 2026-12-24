// Fast export trades file size for latency: RGBA8, filter None, zlib stored
// blocks. Write directly into the final PNG, without a second canvas copy.
const crc = new Uint32Array(4 * 256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  crc[i] = c;
}
for (let i = 256; i < crc.length; i++) {
  const c = crc[i - 256];
  crc[i] = (c >>> 8) ^ crc[c & 255];
}

function checksum(view, start, end) {
  let c = -1, i = start;
  for (; i + 4 <= end; i += 4) {
    c ^= view.getUint32(i, true);
    c = crc[768 + (c & 255)] ^ crc[512 + ((c >>> 8) & 255)]
      ^ crc[256 + ((c >>> 16) & 255)] ^ crc[c >>> 24];
  }
  for (; i < end; i++) c = (c >>> 8) ^ crc[(c ^ view.getUint8(i)) & 255];
  return ~c;
}

export function fastPng({ data, width, height }) {
  const stride = width * 4;
  const raw = (stride + 1) * height;
  const idat = 2 + 5 * Math.ceil(raw / 65535) + raw + 4;
  if (idat > 0x7fffffff || data.length !== stride * height) throw new RangeError('PNG 尺寸无效');
  const bytes = new Uint8Array(57 + idat);
  const view = new DataView(bytes.buffer);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452); // IHDR
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  view.setUint32(29, checksum(view, 12, 29));
  view.setUint32(33, idat);
  view.setUint32(37, 0x49444154); // IDAT
  view.setUint16(41, 0x7801);
  let pos = 43, src = 0, column = 0;
  let a = 1, b = 0;
  for (let left = raw; left > 0; left -= 65535) {
    const n = Math.min(left, 65535);
    bytes[pos++] = +(left === n);
    view.setUint16(pos, n, true);
    view.setUint16(pos + 2, ~n, true);
    pos += 4;
    const begin = pos, end = pos + n;
    while (pos < end) {
      if (column === 0) { pos++; column++; } // zero-initialized filter byte
      const take = Math.min(end - pos, stride + 1 - column);
      bytes.set(data.subarray(src, src + take), pos);
      src += take;
      pos += take;
      column = (column + take) % (stride + 1);
    }
    // Adler-32 over the scanlines, excluding DEFLATE headers.
    for (let i = begin; i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521;
    b %= 65521;
  }
  view.setUint32(pos, (b << 16) | a);
  view.setUint32(pos + 4, checksum(view, 37, pos + 4));
  bytes.set([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130], pos + 8); // IEND
  return new Blob([bytes], { type: 'image/png' });
}
