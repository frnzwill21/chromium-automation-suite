(function (global) {
    'use strict';

    const CRC_TABLE = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        CRC_TABLE[i] = c >>> 0;
    }

    function crc32(bytes) {
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    function toUint8Array(data) {
        if (data instanceof Uint8Array) return data;
        if (typeof data === 'string') {
            return new TextEncoder().encode(data);
        }
        if (data instanceof ArrayBuffer) return new Uint8Array(data);
        throw new TypeError('Zip entry data must be string, Uint8Array, or ArrayBuffer');
    }

    async function tryDeflateRaw(bytes) {
        if (bytes.length < 128) return null;
        if (typeof CompressionStream !== 'undefined') {
            try {
                const cs = new CompressionStream('deflate-raw');
                const writer = cs.writable.getWriter();
                const reader = cs.readable.getReader();
                const writePromise = writer.write(bytes).then(() => writer.close());
                const chunks = [];
                let total = 0;
                const readPromise = (async () => {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        chunks.push(value);
                        total += value.length;
                    }
                })();
                await Promise.all([writePromise, readPromise]);
                if (total >= bytes.length) return null;
                const out = new Uint8Array(total);
                let offset = 0;
                for (const c of chunks) {
                    out.set(c, offset);
                    offset += c.length;
                }
                return out;
            } catch (e) {}
        }
        if (typeof require === 'function') {
            try {
                const zlib = require('zlib');
                const deflated = zlib.deflateRawSync(bytes);
                if (deflated && deflated.length < bytes.length) {
                    return new Uint8Array(deflated.buffer, deflated.byteOffset, deflated.byteLength);
                }
            } catch (e) {}
        }
        return null;
    }

    function dosDateTime(date = new Date()) {
        const year = Math.max(1980, date.getFullYear());
        const dosTime = ((date.getHours() & 0x1F) << 11)
            | ((date.getMinutes() & 0x3F) << 5)
            | ((date.getSeconds() >> 1) & 0x1F);
        const dosDate = (((year - 1980) & 0x7F) << 9)
            | (((date.getMonth() + 1) & 0x0F) << 5)
            | (date.getDate() & 0x1F);
        return { dosTime, dosDate };
    }

    async function createZip(entries, options = {}) {
        const compress = options.compress !== false;
        const { dosTime, dosDate } = dosDateTime(options.date || new Date());
        const encoder = new TextEncoder();
        const localParts = [];
        const centralParts = [];
        let offset = 0;
        const usedZipNames = new Set();

        for (const entry of entries) {
            let cleanName = String(entry.name || 'file.txt').replace(/\\/g, '/').replace(/^(\.\.\/)+/, '').replace(/^\/+/, '') || 'file.txt';
            if (usedZipNames.has(cleanName.toLowerCase())) {
                const dot = cleanName.lastIndexOf('.');
                const stem = dot > 0 ? cleanName.slice(0, dot) : cleanName;
                const ext = dot > 0 ? cleanName.slice(dot) : '';
                let n = 2;
                while (usedZipNames.has(`${stem}-${n}${ext}`.toLowerCase())) n++;
                cleanName = `${stem}-${n}${ext}`;
            }
            usedZipNames.add(cleanName.toLowerCase());
            const nameBytes = encoder.encode(cleanName);
            const rawBytes = toUint8Array(entry.data);
            const checksum = crc32(rawBytes);

            let method = 0; // STORE
            let payload = rawBytes;
            if (compress) {
                const deflated = await tryDeflateRaw(rawBytes);
                if (deflated) {
                    method = 8; // DEFLATE
                    payload = deflated;
                }
            }

            // Local file header (30 bytes + filename)
            const localHeader = new Uint8Array(30 + nameBytes.length);
            const lv = new DataView(localHeader.buffer);
            lv.setUint32(0, 0x04034B50, true);
            lv.setUint16(4, 20, true);          // version needed
            lv.setUint16(6, 0x0800, true);      // UTF-8 filename flag
            lv.setUint16(8, method, true);      // compression method
            lv.setUint16(10, dosTime, true);
            lv.setUint16(12, dosDate, true);
            lv.setUint32(14, checksum, true);
            lv.setUint32(18, payload.length, true);
            lv.setUint32(22, rawBytes.length, true);
            lv.setUint16(26, nameBytes.length, true);
            lv.setUint16(28, 0, true);          // extra field length
            localHeader.set(nameBytes, 30);

            localParts.push(localHeader, payload);

            // Central directory header (46 bytes + filename)
            const centralHeader = new Uint8Array(46 + nameBytes.length);
            const cv = new DataView(centralHeader.buffer);
            cv.setUint32(0, 0x02014B50, true);
            cv.setUint16(4, 20, true);          // version made by
            cv.setUint16(6, 20, true);          // version needed
            cv.setUint16(8, 0x0800, true);      // UTF-8 flag
            cv.setUint16(10, method, true);
            cv.setUint16(12, dosTime, true);
            cv.setUint16(14, dosDate, true);
            cv.setUint32(16, checksum, true);
            cv.setUint32(20, payload.length, true);
            cv.setUint32(24, rawBytes.length, true);
            cv.setUint16(28, nameBytes.length, true);
            cv.setUint16(30, 0, true);          // extra
            cv.setUint16(32, 0, true);          // comment
            cv.setUint16(34, 0, true);          // disk start
            cv.setUint16(36, 0, true);          // internal attrs
            cv.setUint32(38, 0, true);          // external attrs
            cv.setUint32(42, offset, true);     // local header offset
            centralHeader.set(nameBytes, 46);

            centralParts.push(centralHeader);
            offset += localHeader.length + payload.length;
        }

        const centralOffset = offset;
        let centralSize = 0;
        for (const c of centralParts) centralSize += c.length;

        // End of central directory record (22 bytes)
        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054B50, true);
        ev.setUint16(4, 0, true);
        ev.setUint16(6, 0, true);
        ev.setUint16(8, entries.length, true);
        ev.setUint16(10, entries.length, true);
        ev.setUint32(12, centralSize, true);
        ev.setUint32(16, centralOffset, true);
        ev.setUint16(20, 0, true);

        const totalSize = centralOffset + centralSize + eocd.length;
        const result = new Uint8Array(totalSize);
        let pos = 0;
        for (const p of localParts) {
            result.set(p, pos);
            pos += p.length;
        }
        for (const p of centralParts) {
            result.set(p, pos);
            pos += p.length;
        }
        result.set(eocd, pos);
        return result;
    }

    const api = { crc32, createZip };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.ZipWriter = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
