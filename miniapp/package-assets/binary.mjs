import { deflateSync } from 'node:zlib';

const crcTable = Uint32Array.from({ length: 256 }, (_, entry) => {
  let remainder = entry;
  for (let bit = 0; bit < 8; bit++) {
    remainder = (remainder >>> 1) ^ ((remainder & 1) ? 0xedb88320 : 0);
  }
  return remainder;
});

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 0xff];
  return (value ^ 0xffffffff) >>> 0;
}

export function zipFiles(entries) {
  // Classic ZIP with stored entries. Every header carries a CRC and a fixed DOS date.
  const files = [];
  const directory = [];
  const flags = 0x0800; // UTF-8 names
  const dosDate = 0x0021; // 1980-01-01
  let offset = 0;
  let directoryLength = 0;
  for (const [name, bytes] of entries) {
    const filename = Buffer.from(name);
    const checksum = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);
    files.push(local, filename, bytes);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, filename);
    offset += local.length + filename.length + bytes.length;
    directoryLength += central.length + filename.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directoryLength, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
}

function pngChunk(type, bytes = Buffer.alloc(0)) {
  const data = Buffer.concat([Buffer.from(type, 'ascii'), bytes]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(data));
  return Buffer.concat([size, data, checksum]);
}

function insideRoundedRectangle(x, y, left, top, right, bottom, radius) {
  const nearX = Math.max(left + radius, Math.min(x, right - radius));
  const nearY = Math.max(top + radius, Math.min(y, bottom - radius));
  return Math.hypot(x - nearX, y - nearY) <= radius;
}

function nearSegment(x, y, fromX, fromY, toX, toY) {
  const deltaX = toX - fromX;
  const deltaY = toY - fromY;
  const projection = ((x - fromX) * deltaX + (y - fromY) * deltaY) / (deltaX ** 2 + deltaY ** 2);
  const fraction = Math.max(0, Math.min(projection, 1));
  return Math.hypot(x - fromX - fraction * deltaX, y - fromY - fraction * deltaY) <= 1.4;
}

export function planCheckIcon(color) {
  const size = color ? 192 : 32;
  const scale = color ? 3.5 : 1;
  const inset = (size - 32 * scale) / 2;
  const background = color ? [23, 63, 67, 255] : [0, 0, 0, 0];
  const white = [255, 255, 255, 255];
  const check = color ? [157, 241, 198, 255] : white;
  const rowLength = size * 4 + 1;
  const pixels = Buffer.alloc(rowLength * size);

  // Use the same clipboard and approval mark in both assets.
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = (column + 0.5 - inset) / scale;
      const y = (row + 0.5 - inset) / scale;
      const position = row * rowLength + 1 + column * 4;
      let pixel = background;
      if (insideRoundedRectangle(x, y, 3, 4, 29, 31, 4)
          && !insideRoundedRectangle(x, y, 5, 6, 27, 29, 2)) pixel = white;
      if (insideRoundedRectangle(x, y, 11, 1, 21, 8, 2)) pixel = white;
      if (nearSegment(x, y, 10, 18, 14, 22) || nearSegment(x, y, 14, 22, 22, 14)) pixel = check;
      pixels.set(pixel, position);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // 8 bits per channel
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND'),
  ]);
}
