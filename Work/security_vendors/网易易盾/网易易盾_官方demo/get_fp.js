/**
 * get_fp.js —— 易盾 ydfp v1.1 指纹参数生成器（Node / execjs / 浏览器）
 *
 * 数据来源：
 *   all_flow.py 中原先写死的 fp 解密密文后得到（CRC32 校验通过）：
 *     {'v':'v1.1','fp':'1611144232528,1953465554735','u':'RfQ1795325279985luK','h':'dun.163.com'}
 *   其中 fp 是两个 MurmurHash 指纹哈希，保持不变（同一设备语义）；
 *   u = 3 随机字符 + 过期时间戳 + 3 随机字符，有效期 15 分钟（900000ms）。
 *
 * 本文件每次调用只刷新 u 的过期时间，并重新加密（随机 4 字节头），
 * 得到新的 "密文:过期时间戳"。
 *
 * 用法：
 *   node:   const { getFp, getFpInfo, decryptFp } = require('./get_fp.js')
 *   execjs: execjs.compile(open('get_fp.js', encoding='utf-8').read()).call('getFp')
 *           execjs...call('getFp', 'dun.163.com')
 *           execjs...call('decryptFp', fp)   // 调试：解密任意 fp
 */
(function (root) {
  'use strict';

  // ---- 解密出来的设备指纹模板（由 build_get_fp.js 注入）----
  var TEMPLATE = {
  "v": "v1.1",
  "fp": "1611144232528,1953465554735",
  "h": "dun.163.com"
};

  // ---- 与 core-optimi module 59 一致的加密常量 ----
  var SEED_KEY_STR = "14731255234d414cF91356d684E4E8F5F56c8f1bc";
  var SBOX = [-9,-84,-50,59,115,102,57,125,94,-15,15,2,-72,-98,-79,38,-56,-49,76,-26,-117,60,90,9,-107,-12,-71,-100,63,42,-18,28,-120,-11,33,45,79,92,37,97,4,58,98,84,-97,-88,95,-104,-13,-89,78,-90,119,-66,13,-5,29,-116,-4,-81,27,40,-59,-43,85,48,-74,109,-64,26,67,-33,-115,0,-37,-102,88,-48,127,-86,41,105,-2,122,-42,112,-94,81,-31,-65,-101,-14,65,49,-67,-114,-103,-87,-19,104,66,-73,-34,-78,-45,-27,-109,-108,47,61,86,43,-54,25,64,-35,-44,53,-112,36,73,89,-82,51,-32,39,-83,80,-85,-111,12,-58,103,-76,-46,-127,34,1,-99,14,-57,110,106,93,-52,11,113,20,-106,75,62,-69,-39,-55,-119,126,114,123,10,77,-121,-8,74,21,-93,17,-61,-21,-105,-126,18,124,-17,52,-10,-77,-24,-22,120,-95,-25,96,-110,22,-23,69,-125,-128,-47,-38,-1,3,-20,100,68,101,5,117,-122,44,-51,-36,-41,24,-80,30,82,-63,-40,-92,91,-6,-53,-124,-62,-28,111,19,50,108,70,-68,-29,-75,99,-91,-60,-70,71,-118,-3,83,87,-7,32,55,31,-123,121,107,-113,46,-30,118,54,23,116,-16,7,6,35,16,-96,56,72,8];
  var B64_ALPHABET = ["2","4","0","a","Y","H","i","Q","x","L","\\","Z","u","f","V","l","g","8","s","P","M","R","6","d","G","k","X","v","O","/","C","b","w","9","W","D","j","1","E","T","y","I","S","c","m","e","o","J","z","3","7","q","t","h","B","r","U","+","K","N","A","5","p","n"];
  var B64_PADDING = 'F';
  var RANDOM_CHARS = 'aZbY0cXdW1eVf2Ug3Th4SiR5jQk6PlO7mNn8MoL9pKqJrIsHtGuFvEwDxCyBzA';
  var TOKEN_TTL = 900000; // 15 分钟

  // ======================== 字节工具 ========================
  function toInt8(v) {
    if (v < -128) return toInt8(256 + v);
    if (v > 127) return toInt8(v - 256);
    return v;
  }
  function xorBytes(a, b) { return toInt8(toInt8(a) ^ toInt8(b)); }
  function xorArrays(a, b) {
    if (!a || !b) return a;
    var len = b.length, result = [];
    for (var i = 0; i < a.length; i++) result[i] = xorBytes(a[i], b[i % len]);
    return result;
  }
  function addArrays(a, b) {
    if (!a || !b) return a;
    var len = b.length, result = [];
    for (var i = 0; i < a.length; i++) result[i] = toInt8(a[i] + b[i % len]);
    return result;
  }
  function intToBytes(n) {
    return [toInt8((n >>> 24) & 255), toInt8((n >>> 16) & 255), toInt8((n >>> 8) & 255), toInt8(255 & n)];
  }
  function copyBytes(src, srcOff, dst, dstOff, len) {
    for (var i = 0; i < len; i++) if (srcOff + i < src.length) dst[dstOff + i] = src[srcOff + i];
    return dst;
  }
  function padTo64(bytes) {
    if (!bytes || bytes.length === 0) return new Array(64).fill(0);
    if (bytes.length >= 64) return bytes.slice(0, 64);
    var result = [];
    for (var i = 0; i < 64; i++) result[i] = bytes[i % bytes.length];
    return result;
  }
  function zeroArray(len) {
    var a = [];
    for (var i = 0; i < len; i++) a[i] = 0;
    return a;
  }
  function stringToBytes(str) {
    if (str == null) return str;
    var encoded = encodeURIComponent(str), result = [];
    for (var i = 0; i < encoded.length; i++) {
      if (encoded[i] === '%') { result.push(parseInt(encoded.substring(i + 1, i + 3), 16)); i += 2; }
      else result.push(encoded.charCodeAt(i));
    }
    return result;
  }

  // ======================== CRC32 ========================
  var CRC32_TABLE = (function () {
    var t = [], c, n, k;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var crc = 4294967295;
    for (var i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ bytes[i]) & 255];
    var raw = intToBytes(crc ^ 4294967295), hex = '0123456789abcdef', out = '';
    for (var j = 0; j < raw.length; j++) {
      var b = raw[j] & 0xff;
      out += hex[(b >>> 4) & 15] + hex[b & 15];
    }
    return out;
  }

  // ======================== SBOX / base64 ========================
  function sboxSubstitute(bytes) {
    if (bytes == null) return null;
    var result = [];
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i];
      result[i] = SBOX[(b >>> 4 & 15) * 16 + (b & 15)];
    }
    return result;
  }
  var INV_SBOX = (function () {
    var inv = new Array(256);
    for (var i = 0; i < 256; i++) inv[SBOX[i] & 255] = i;
    return inv;
  })();
  function invSboxSubstitute(bytes) {
    var result = [];
    for (var i = 0; i < bytes.length; i++) result[i] = toInt8(INV_SBOX[bytes[i] & 255]);
    return result;
  }

  function b64Encode3(bytes, off, len) {
    var out = [], a, b, c;
    if (len === 1) {
      a = bytes[off];
      out.push(B64_ALPHABET[a >>> 2 & 63]);
      out.push(B64_ALPHABET[(a << 4 & 48)]);
      out.push(B64_PADDING, B64_PADDING);
    } else if (len === 2) {
      a = bytes[off]; b = bytes[off + 1];
      out.push(B64_ALPHABET[a >>> 2 & 63]);
      out.push(B64_ALPHABET[(a << 4 & 48) + (b >>> 4 & 15)]);
      out.push(B64_ALPHABET[(b << 2 & 60)]);
      out.push(B64_PADDING);
    } else {
      a = bytes[off]; b = bytes[off + 1]; c = bytes[off + 2];
      out.push(B64_ALPHABET[a >>> 2 & 63]);
      out.push(B64_ALPHABET[(a << 4 & 48) + (b >>> 4 & 15)]);
      out.push(B64_ALPHABET[(b << 2 & 60) + (c >>> 6 & 3)]);
      out.push(B64_ALPHABET[c & 63]);
    }
    return out.join('');
  }
  function b64Encode(bytes) {
    if (!bytes || bytes.length === 0) return '';
    var chunks = [];
    for (var i = 0; i < bytes.length; ) {
      var left = bytes.length - i;
      if (left >= 3) { chunks.push(b64Encode3(bytes, i, 3)); i += 3; }
      else { chunks.push(b64Encode3(bytes, i, left)); break; }
    }
    return chunks.join('');
  }
  function b64Decode(str) {
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < str.length; i++) {
      var v = B64_ALPHABET.indexOf(str[i]);
      if (v < 0) continue;
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    return out;
  }

  // ======================== 加密（与 module 59 一致）========================
  function encrypt(dataBytes, randomKey, expandedKey) {
    if (!dataBytes || dataBytes.length === 0) return zeroArray(64);
    var dataLen = dataBytes.length;
    var padSize = dataLen % 64 <= 60 ? 64 - dataLen % 64 - 4 : 128 - dataLen % 64 - 4;
    var padded = [];
    copyBytes(dataBytes, 0, padded, 0, dataLen);
    for (var i = 0; i < padSize; i++) padded[dataLen + i] = 0;
    copyBytes(intToBytes(dataLen), 0, padded, dataLen + padSize, 4);

    var numBlocks = padded.length / 64, blocks = [];
    for (var b = 0; b < numBlocks; b++) blocks[b] = padded.slice(b * 64, b * 64 + 64);

    var output = [];
    copyBytes(randomKey, 0, output, 0, 4);
    var prevBlock = expandedKey;

    for (var j = 0; j < blocks.length; j++) {
      var block = blocks[j], step = [], c;
      for (i = 0; i < block.length; i++) step[i] = xorBytes(block[i], 37);
      c = 35;
      for (i = 0; i < step.length; i++) step[i] = xorBytes(step[i], c--);
      c = -44;
      for (i = 0; i < step.length; i++) step[i] = toInt8(step[i] + c++);
      step = xorArrays(step, expandedKey);
      if (prevBlock != null) for (i = 0; i < step.length; i++) step[i] = toInt8(step[i] + prevBlock[i % prevBlock.length]);
      step = xorArrays(step, prevBlock);
      var result = sboxSubstitute(sboxSubstitute(step));
      copyBytes(result, 0, output, j * 64 + 4, 64);
      prevBlock = result;
    }
    return output;
  }

  // ======================== 解密（调试/校验用）========================
  function decrypt(rawBytes) {
    if (rawBytes.length < 4) throw new Error('fp 长度不足');
    var randomKey = rawBytes.slice(0, 4);
    var expandedKey = padTo64(xorArrays(padTo64(stringToBytes(SEED_KEY_STR)), padTo64(randomKey)));
    var prev = expandedKey, plain = [];
    for (var off = 4; off < rawBytes.length; off += 64) {
      var block = rawBytes.slice(off, off + 64);
      var x = invSboxSubstitute(invSboxSubstitute(block));
      x = xorArrays(x, prev);
      x = x.map(function (v, i) { return toInt8(v - prev[i % prev.length]); });
      x = xorArrays(x, expandedKey);
      var c = -44;
      x = x.map(function (v) { return toInt8(v - c++); });
      c = 35;
      x = x.map(function (v) { return toInt8(v ^ c--); });
      x = x.map(function (v) { return toInt8(v ^ 37); });
      plain = plain.concat(x);
      prev = block;
    }
    var n = plain.length;
    var len = ((plain[n - 4] & 255) << 24 | (plain[n - 3] & 255) << 16 | (plain[n - 2] & 255) << 8 | (plain[n - 1] & 255)) >>> 0;
    if (len < 8 || len > plain.length - 4) throw new Error('长度字段异常: ' + len);
    var body = plain.slice(0, len);
    var data = body.slice(0, len - 8);
    var crcStored = String.fromCharCode.apply(null, body.slice(len - 8).map(function (v) { return v & 255; }));
    var crcCalc = crc32(data);
    var text = typeof Buffer !== 'undefined'
      ? Buffer.from(data.map(function (v) { return v & 255; })).toString('utf8')
      : decodeURIComponent(data.map(function (v) { return '%' + ('0' + (v & 255).toString(16)).slice(-2); }).join(''));
    return { text: text, crcStored: crcStored, crcCalc: crcCalc, crcOk: crcStored === crcCalc, length: len, rawLength: rawBytes.length };
  }

  function parsePlain(text) {
    var out = {};
    var re = /'(v|fp|u|h)':'([^']*)'/g, m;
    while ((m = re.exec(text))) out[m[1]] = m[2];
    return out;
  }
  function decryptFp(fpString) {
    var idx = fpString.lastIndexOf(':');
    if (idx < 0) throw new Error('fp 格式错误（缺少 :timestamp）');
    var raw = b64Decode(fpString.slice(0, idx));
    var dec = decrypt(raw);
    dec.fields = parsePlain(dec.text);
    dec.expiry = +fpString.slice(idx + 1);
    return dec;
  }

  // ======================== 对外 API ========================
  function randomString(len) {
    var s = '';
    for (var i = 0; i < len; i++) s += RANDOM_CHARS[Math.floor(Math.random() * RANDOM_CHARS.length)];
    return s;
  }

  function getFp(hostname) {
    var expiry = Date.now() + TOKEN_TTL;
    var u = randomString(3) + expiry + randomString(3);
    var h = hostname || TEMPLATE.h;
    var text = "{'v':'" + TEMPLATE.v + "','fp':'" + TEMPLATE.fp + "','u':'" + u + "','h':'" + h + "'}";

    var dataBytes = stringToBytes(text);
    var withCrc = dataBytes.concat(stringToBytes(crc32(dataBytes)));
    var randomKey = [];
    for (var i = 0; i < 4; i++) randomKey[i] = toInt8(Math.floor(Math.random() * 256));
    var expandedKey = padTo64(xorArrays(padTo64(stringToBytes(SEED_KEY_STR)), padTo64(randomKey)));
    var output = encrypt(withCrc, randomKey, expandedKey);
    return b64Encode(output) + ':' + expiry;
  }

  function getFpInfo() {
    return { v: TEMPLATE.v, fp: TEMPLATE.fp, h: TEMPLATE.h, ttl: TOKEN_TTL };
  }

  var api = { getFp: getFp, getFpInfo: getFpInfo, decryptFp: decryptFp, _encrypt: encrypt, _b64Decode: b64Decode };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.getFp = getFp;
    root.getFpInfo = getFpInfo;
    root.decryptFp = decryptFp;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
