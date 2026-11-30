/**
 * ============================================================================
 * 网易易盾 NECaptcha 2.28.5 —— cb 参数纯算实现（从 3_core-optimi.js 扣出）
 * ============================================================================
 *
 * 源码对应关系（均指 3_core-optimi.js 的行号）：
 *
 *   源位置                        原名                      → 本文件
 *   --------------------------------------------------------------------------
 *   7567  fn _0x62692()           _0x62692                  → getCb()          cb 生成
 *   108   module 3 uuid           _0x2b4c4d                 → uuid()           随机串
 *   1011  module 10 exports.aes   _0x3ebd00                 → aesEncrypt()     魔改 AES
 *   996   module 10 genKeyIv      _0x37afb7                 → genKeyIv()       生成 key/iv
 *   905   module 10 genRand4      _0x3c6402                 → genRand4()       4 字节随机数
 *   870   module 10 padData       _0x5dfb84                 → padData()        填充到 64 字节块
 *   863   module 10 expandTo64    _0x17d8ba                 → expandTo64()     循环扩展到 64
 *   879   module 10 splitBlocks   _0x541d79                 → splitBlocks64()  按 64 分块
 *   891   module 10 sboxMap       _0x1556d2                 → sboxMap()        SBOX 查表
 *   983   module 10 roundTransform _0x34ece2                → roundTransform() 轮变换指令序列
 *   2432  module 26 字节工具族                               → 工具函数区
 *   2554  module 27 常量表                                   → 常量区
 *   5957  module 58 base64EncodePrivate                      → 同名
 *
 * 算法流程（getCb）：
 *   1. uuid(32)：从 "0-9A-Za-z" 62 字符表中随机取 32 个字符；
 *   2. 把 "vfnv46" 逐字符覆盖到下标 [1,10,12,13,26,31]；
 *   3. 魔改 AES 加密这 32 位串：
 *        · 明文末尾追加 CRC32(明文) 的 8 字符 hex 串；
 *        · 填充到 64 字节对齐：补 0，末尾 4 字节写入原始长度（大端）；
 *        · key = __SEED_KEY__(16字节) 循环扩展到 64 字节，
 *                再异或（4 个随机字节循环扩展后的 64 字节）；
 *        · iv  = 那 4 个随机字节（直接写在密文最前面，服务端据此重建 key）；
 *        · 每 64 字节块：roundTransform(块) ⊕ key → +prev → ⊕prev
 *                        → 两次 SBOX 查表 = 新 prev（类 CBC 链式，prev 初值 = key）；
 *   4. 自定义字母表 base64 编码（__BASE64_ALPHABET__，填充符 "7"）。
 *
 * 特性：cb 每次调用结果都不同（uuid 与 4 字节随机数都依赖 Math.random）；
 *       服务端通过密文内嵌的 CRC32 校验其合法性，而非固定值比对。
 *
 * 验证：同目录 verify_cb_equiv.js 与 3_core-optimi.js 原始模块做同种子差分。
 * ============================================================================
 */

// =============================== 常量区（module 27） ===============================
// 256 项自定义 SBOX，以 512 个 hex 字符存储（每 2 hex 一个字节）
var __SBOX__ = "a7be3f3933fa8c5fcf86c4b6908b569ba1e26c1a6d7cfbf60ae4b00e074a194dac4b73e7f898541159a39d08183b76eedee3ed341e6685d2357440158394b1ff03a9004cbbb5ca7dcb7f41489a16e03dcc9c71eb3c9796685b1d01b4d56193a6e1f1a2470445c191ae49c5d82765dc82c350f263387a24a502fcbf442e2dddaad0e936d9ea22b89275307b42518fbc3a626ba806d4ecd6d725f50cc8c72fefa4551ccd6fc9b2b7ab954f815c7264c6e51f4eaf99885a79892b1b60a0b3526e57ba5d178d370958847eb9fd28f9ce0bc023f4148a2adfe632126769057043d3bd8eda0df7872629f3809ef05310e83113216afe202c460fc23e789f77d1addb5e";
// 轮变换指令序列：每 4 个 hex 一条指令 —— 前 2 hex = 函数索引，后 2 hex = 参数
//   03 76 → 索引3 xor 递增(118)   06 da → 索引6 加法 递减(218)
//   02 96 → 索引2 加法 固定(150)  05 5c → 索引5 xor 递减(92)
var __ROUND_KEY__ = "037606da0296055c";
// 固定种子密钥（16 字节）
var __SEED_KEY__ = "fd6a43ae25f74398b61c03c83be37449";
// 私有 base64 字母表（64 字符）与填充符
var __BASE64_ALPHABET__ = "MB.CfHUzEeJpsuGkgNwhqiSaI4Fd9L6jYKZAxn1/Vml0c5rbXRP+8tD3QTO2vWyo";
var __BASE64_PADDING__ = "7";
// 公共 base64 字母表（供 base64Encode/base64Decode 使用，cb 流程用不到）
var BASE64_ALPHABET_PUBLIC = "i/x1XgU0z7k8N+lCpOnPrv6\\qu2Gj9HRcwTYZ4bfSJBhaWstAeoMIEQ5mDdVFLKy";

// ============================ 字节工具区（module 26） ============================
// 把整数折返到有符号字节范围 [-128, 127]
function toByte(n) {
  return n < -128 ? toByte(256 + n) : n > 127 ? toByte(n - 256) : n;
}

// 创建 length 个 value 的数组（源码 _0x3da674 / _0x85b935）
function paddingArrayZero(length, value) {
  var out = [];
  for (var i = 0; i < length; i++) out.push(value);
  return out;
}

// 带折返的字节加法（源码 _0x6470c6）
function shift(a, b) {
  return toByte(a + b);
}

// 带折返的字节异或（源码 _0x9e274a）
function xor(a, b) {
  return toByte(toByte(a) ^ toByte(b));
}

// 逐字节加法，key 循环使用（源码 _0x474f75）
function shifts(bytes, key) {
  var out = [];
  var klen = key.length;
  for (var i = 0, n = bytes.length; i < n; i++) {
    out[i] = shift(bytes[i], key[i % klen]);
  }
  return out;
}

// 逐字节异或，key 循环使用（源码 _0x54cf1d）
function xors(bytes, key) {
  var out = [];
  var klen = key.length;
  for (var i = 0, n = bytes.length; i < n; i++) {
    out[i] = xor(bytes[i], key[i % klen]);
  }
  return out;
}

// uint32 → 4 字节大端（每字节折返）（源码 _0x1128f7）
function intToBytes(n) {
  var out = [];
  out[0] = toByte(n >>> 24 & 255);
  out[1] = toByte(n >>> 16 & 255);
  out[2] = toByte(n >>> 8 & 255);
  out[3] = toByte(255 & n);
  return out;
}

// hex 字符串 → 字节数组（源码 _0x18c57a）
function hexsToBytes(str) {
  str = "" + str;
  var out = [];
  for (var i = 0, pos = 0, len = str.length / 2; i < len; i++) {
    var hi = parseInt(str.charAt(pos++), 16) << 4;
    var lo = parseInt(str.charAt(pos++), 16);
    out[i] = toByte(hi + lo);
  }
  return out;
}

// UTF-8 字符串 → 字节数组（内部先 encodeURIComponent 再逐 %XX 解析）（源码 _0x312bea）
function stringToBytes(str) {
  str = encodeURIComponent(str);
  var out = [];
  for (var i = 0, n = str.length; i < n; i++) {
    if (str.charAt(i) === "%") {
      // 注意：源码是 i + 2 < n（不是 <=），末尾孤立 %XX 会被丢弃
      if (i + 2 < n) out.push(hexsToBytes(str.charAt(++i) + str.charAt(++i))[0]);
    } else {
      out.push(toByte(str.charCodeAt(i)));
    }
  }
  return out;
}

// 字节 → 2 个 hex 字符（源码 _0x50d2f1）
function toHexByte(b) {
  var t = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b", "c", "d", "e", "f"];
  return "" + t[b >>> 4 & 15] + t[15 & b];
}

// 字节数组 → hex 字符串（源码 _0x18e809）
function bytesToHex(bytes) {
  return bytes.map(toHexByte).join("");
}

// 字节数组 → UTF-8 字符串（源码 _0x8d3c78，供 xorDecode 使用）
function bytesToString(bytes) {
  var out = [];
  for (var i = 0, n = bytes.length; i < n; i++) {
    out.push("%");
    out.push(toHexByte(bytes[i]));
  }
  return decodeURIComponent(out.join(""));
}

// 2 个 hex 字符 → 字节（源码 _0x1ca2ea）
function hexToByte(hex2) {
  return toByte((parseInt(hex2.charAt(0), 16) << 4) + parseInt(hex2.charAt(1), 16));
}

// 从 src 拷贝 len 字节到 dst（源码 _0x242d4e）
function copyToBytes(src, srcPos, dst, dstPos, len) {
  for (var i = 0; i < len; i++) {
    if (srcPos + i < src.length) dst[dstPos + i] = src[srcPos + i];
  }
  return dst;
}

// 标准 CRC32 查找表（源码 module 26 内联表）
var CRC32_TABLE = [0, 1996959894, 3993919788, 2567524794, 124634137, 1886057615, 3915621685, 2657392035, 249268274, 2044508324, 3772115230, 2547177864, 162941995, 2125561021, 3887607047, 2428444049, 498536548, 1789927666, 4089016648, 2227061214, 450548861, 1843258603, 4107580753, 2211677639, 325883990, 1684777152, 4251122042, 2321926636, 335633487, 1661365465, 4195302755, 2366115317, 997073096, 1281953886, 3579855332, 2724688242, 1006888145, 1258607687, 3524101629, 2768942443, 901097722, 1119000684, 3686517206, 2898065728, 853044451, 1172266101, 3705015759, 2882616665, 651767980, 1373503546, 3369554304, 3218104598, 565507253, 1454621731, 3485111705, 3099436303, 671266974, 1594198024, 3322730930, 2970347812, 795835527, 1483230225, 3244367275, 3060149565, 1994146192, 31158534, 2563907772, 4023717930, 1907459465, 112637215, 2680153253, 3904427059, 2013776290, 251722036, 2517215374, 3775830040, 2137656763, 141376813, 2439277719, 3865271297, 1802195444, 476864866, 2238001368, 4066508878, 1812370925, 453092731, 2181625025, 4111451223, 1706088902, 314042704, 2344532202, 4240017532, 1658658271, 366619977, 2362670323, 4224994405, 1303535960, 984961486, 2747007092, 3569037538, 1256170817, 1037604311, 2765210733, 3554079995, 1131014506, 879679996, 2909243462, 3663771856, 1141124467, 855842277, 2852801631, 3708648649, 1342533948, 654459306, 3188396048, 3373015174, 1466479909, 544179635, 3110523913, 3462522015, 1591671054, 702138776, 2966460450, 3352799412, 1504918807, 783551873, 3082640443, 3233442989, 3988292384, 2596254646, 62317068, 1957810842, 3939845945, 2647816111, 81470997, 1943803523, 3814918930, 2489596804, 225274430, 2053790376, 3826175755, 2466906013, 167816743, 2097651377, 4027552580, 2265490386, 503444072, 1762050814, 4150417245, 2154129355, 426522225, 1852507879, 4275313526, 2312317920, 282753626, 1742555852, 4189708143, 2394877945, 397917763, 1622183637, 3604390888, 2714866558, 953729732, 1340076626, 3518719985, 2797360999, 1068828381, 1219638859, 3624741850, 2936675148, 906185462, 1090812512, 3747672003, 2825379669, 829329135, 1181335161, 3412177804, 3160834842, 628085408, 1382605366, 3423369109, 3138078467, 570562233, 1426400815, 3317316542, 2998733608, 733239954, 1555261956, 3268935591, 3050360625, 752459403, 1541320221, 2607071920, 3965973030, 1969922972, 40735498, 2617837225, 3943577151, 1913087877, 83908371, 2512341634, 3803740692, 2075208622, 213261112, 2463272603, 3855990285, 2094854071, 198958881, 2262029012, 4057260610, 1759359992, 534414190, 2176718541, 4139329115, 1873836001, 414664567, 2282248934, 4279200368, 1711684554, 285281116, 2405801727, 4167216745, 1634467795, 376229701, 2685067896, 3608007406, 1308918612, 956543938, 2808555105, 3495958263, 1231636301, 1047427035, 2932959818, 3654703836, 1088359270, 936918000, 2847714899, 3736837829, 1202900863, 817233897, 3183342108, 3401237130, 1404277552, 615818150, 3134207493, 3453421203, 1423857449, 601450431, 3009837614, 3294710456, 1567103746, 711928724, 3020668471, 3272380065, 1510334235, 755167117];

// CRC32，返回 8 字符小写 hex 串（源码 _0x1afea9）
function genCrc32(bytes) {
  var crc = 4294967295;
  for (var i = 0, n = bytes.length; i < n; i++) {
    crc = crc >>> 8 ^ CRC32_TABLE[255 & (crc ^ bytes[i])];
  }
  return bytesToHex(intToBytes(4294967295 ^ crc));
}

// ============================ base64 区（module 58） ============================
// 把 1~3 字节编码为 4 个字符（源码 _0x2d84c6）
function base64EncodeChunk(chunk, alphabet, padding) {
  var b0, b1, b2, out = [];
  switch (chunk.length) {
    case 1:
      b0 = chunk[0];
      b1 = b2 = 0;
      out.push(alphabet[b0 >>> 2 & 63], alphabet[(b0 << 4 & 48) + (b1 >>> 4 & 15)], padding, padding);
      break;
    case 2:
      b0 = chunk[0];
      b1 = chunk[1];
      b2 = 0;
      out.push(alphabet[b0 >>> 2 & 63], alphabet[(b0 << 4 & 48) + (b1 >>> 4 & 15)], alphabet[(b1 << 2 & 60) + (b2 >>> 6 & 3)], padding);
      break;
    case 3:
      b0 = chunk[0];
      b1 = chunk[1];
      b2 = chunk[2];
      out.push(alphabet[b0 >>> 2 & 63], alphabet[(b0 << 4 & 48) + (b1 >>> 4 & 15)], alphabet[(b1 << 2 & 60) + (b2 >>> 6 & 3)], alphabet[63 & b2]);
      break;
    default:
      return "";
  }
  return out.join("");
}

// 字节数组 → base64 字符串（源码 _0x4c4b3e）
function base64EncodeBytes(bytes, alphabet, padding) {
  if (!bytes || 0 === bytes.length) return "";
  try {
    var out = [];
    var i = 0;
    while (i < bytes.length) {
      if (!(i + 3 <= bytes.length)) {
        out.push(base64EncodeChunk(bytes.slice(i), alphabet, padding));
        break;
      }
      var chunk = bytes.slice(i, i + 3);
      out.push(base64EncodeChunk(chunk, alphabet, padding));
      i += 3;
    }
    return out.join("");
  } catch (e) {
    return "";
  }
}

// 私有字母表 base64（cb 流程使用）（源码 _0x491e42）
function base64EncodePrivate(data, alphabetStr, paddingChar) {
  var alphabet = void 0 !== alphabetStr && null !== alphabetStr ? alphabetStr : __BASE64_ALPHABET__;
  var padding = void 0 !== paddingChar && null !== paddingChar ? paddingChar : __BASE64_PADDING__;
  return base64EncodeBytes(data, alphabet.split(""), padding);
}

// 公共字母表 base64（源码 _0x16ff0d）
function base64Encode(data) {
  return base64EncodeBytes(data, BASE64_ALPHABET_PUBLIC.split(""), "3");
}

// 4 个索引 → 1~3 字节（源码 _0x343900）
function base64DecodeChunk(chunk) {
  var out = [];
  switch (chunk.length) {
    case 2:
      out.push(toByte((chunk[0] << 2 & 255) + (chunk[1] >>> 4 & 3)));
      break;
    case 3:
      out.push(toByte((chunk[0] << 2 & 255) + (chunk[1] >>> 4 & 3)));
      out.push(toByte((chunk[1] << 4 & 255) + (chunk[2] >>> 2 & 15)));
      break;
    case 4:
      out.push(toByte((chunk[0] << 2 & 255) + (chunk[1] >>> 4 & 3)));
      out.push(toByte((chunk[1] << 4 & 255) + (chunk[2] >>> 2 & 15)));
      out.push(toByte((chunk[2] << 6 & 255) + (63 & chunk[3])));
      break;
  }
  return out;
}

// 公共字母表 base64 解码（源码 _0x337fe6 / _0x527c2b）
function base64Decode(str) {
  var alphabet = BASE64_ALPHABET_PUBLIC.split("");
  var indexOf = function (c) {
    return alphabet.indexOf(c);
  };
  var padPos = str.indexOf("3");
  var chars = padPos !== -1 ? str.substring(0, padPos).split("") : str.split("");
  var out = [];
  var i = 0;
  while (i < chars.length) {
    if (!(i + 4 <= chars.length)) {
      out = out.concat(base64DecodeChunk(chars.slice(i).map(indexOf)));
      break;
    }
    var quad = chars.slice(i, i + 4).map(indexOf);
    out = out.concat(base64DecodeChunk(quad));
    i += 4;
  }
  return out;
}

// ============================== 魔改 AES（module 10） ==============================
// 数组拷贝（源码 _0x121dbc）
function arrayCopy(arr) {
  if (Array.isArray(arr)) {
    var out = [];
    for (var i = 0, n = arr.length; i < n; i++) out[i] = arr[i];
    return out;
  }
  return Array.from(arr);
}

// 循环扩展到 64 字节；>=64 时取前 64（源码 _0x17d8ba）
function expandTo64(bytes) {
  var out = [];
  if (!bytes.length) return paddingArrayZero(64, 0);
  if (bytes.length >= 64) return bytes.splice(0, 64);
  for (var i = 0; i < 64; i++) out[i] = bytes[i % bytes.length];
  return out;
}

// 填充：补 0 到 64 字节对齐，末尾 4 字节写原始长度（大端）（源码 _0x5dfb84）
function padData(data) {
  if (!data.length) return paddingArrayZero(64, 0);
  var out = [];
  var len = data.length;
  var padLen = len % 64 <= 60 ? 64 - len % 64 - 4 : 128 - len % 64 - 4;
  copyToBytes(data, 0, out, 0, len);
  for (var i = 0; i < padLen; i++) out[len + i] = 0;
  copyToBytes(intToBytes(len), 0, out, len + padLen, 4);
  return out;
}

// 按 64 字节分块（源码 _0x541d79）
function splitBlocks64(data) {
  if (data.length % 64 !== 0) return [];
  var blocks = [];
  var count = data.length / 64;
  var idx = 0;
  for (var i = 0; i < count; i++) {
    blocks[i] = [];
    for (var j = 0; j < 64; j++) blocks[i][j] = data[idx++];
  }
  return blocks;
}

// SBOX 查表缓存（源码 _0x1556d2 每次重新 hexsToBytes，这里缓存，结果等价）
var SBOX_BYTES = null;

// 每个字节查 SBOX：sbox[高半字节 * 16 + 低半字节]（源码 _0x1556d2）
function sboxMap(bytes) {
  if (!SBOX_BYTES) SBOX_BYTES = hexsToBytes(__SBOX__);
  var sbox = SBOX_BYTES;
  var out = [];
  if (!bytes.length) return out;
  for (var i = 0, n = bytes.length; i < n; i++) {
    var b = bytes[i];
    out[i] = sbox[16 * (b >>> 4 & 15) + (15 & b)];
  }
  return out;
}

// 4 个随机字节，每个折返到 [-128,127]（源码 _0x3c6402）
function genRand4() {
  var out = [];
  for (var i = 0; i < 4; i++) out[i] = toByte(Math.floor(256 * Math.random()));
  return out;
}

// 生成 [64字节 key, 4字节随机数]（源码 _0x37afb7）
//   key = SEED_KEY 循环扩展 64 字节，再异或「4 随机字节循环扩展 64 字节」，再扩展一次
function genKeyIv() {
  var seedBytes = stringToBytes(__SEED_KEY__);
  var rand4 = genRand4();
  var key = expandTo64(seedBytes);
  key = xors(key, expandTo64(rand4));
  key = expandTo64(key);
  return [key, rand4];
}

// ---- 轮变换的 7 个指令实现（源码 _0x509c46 / _0x5dd6b9 / _0x1d8917 /
//      _0x5995f1 / _0x446610 / _0x20f9c7 / _0x23c1c7） ----
function rxNoop(block) {
  return block;
}
function rxXorConst(block, k) {
  if (!block.length) return [];
  k = toByte(k);
  var out = [];
  for (var i = 0, n = block.length; i < n; i++) out.push(xor(block[i], k));
  return out;
}
function rxAddConst(block, k) {
  if (!block.length) return [];
  k = toByte(k);
  var out = [];
  for (var i = 0, n = block.length; i < n; i++) out.push(shift(block[i], k));
  return out;
}
function rxXorInc(block, k) {
  if (!block.length) return [];
  k = toByte(k);
  var out = [];
  for (var i = 0, n = block.length; i < n; i++) out.push(xor(block[i], k++));
  return out;
}
function rxAddInc(block, k) {
  if (!block.length) return [];
  k = toByte(k);
  var out = [];
  for (var i = 0, n = block.length; i < n; i++) out.push(shift(block[i], k++));
  return out;
}
function rxXorDec(block, k) {
  if (!block.length) return [];
  k = toByte(k);
  var out = [];
  for (var i = 0, n = block.length; i < n; i++) out.push(xor(block[i], k--));
  return out;
}
function rxAddDec(block, k) {
  if (!block.length) return [];
  k = toByte(k);
  var out = [];
  for (var i = 0, n = block.length; i < n; i++) out.push(shift(block[i], k--));
  return out;
}

var ROUND_OPS = [rxNoop, rxXorConst, rxAddConst, rxXorInc, rxAddInc, rxXorDec, rxAddDec];

// 按 __ROUND_KEY__ 指令序列做轮变换（源码 _0x34ece2）
function roundTransform(block) {
  var key = __ROUND_KEY__;
  for (var i = 0, n = key.length; i < n;) {
    var opIdx = hexToByte(key.substring(i, i + 2));
    var arg = hexToByte(key.substring(i + 2, i + 4));
    block = ROUND_OPS[opIdx](block, arg);
    i += 4;
  }
  return block;
}

// 魔改 AES 加密，返回私有字母表 base64（源码 _0x3ebd00 即 exports.aes）
function aesEncrypt(plaintext) {
  var plainBytes = stringToBytes(plaintext);
  var keyIv = genKeyIv();
  var key = keyIv[0];
  var rand4 = keyIv[1];
  // 明文末尾追加 CRC32(明文) 的 8 字符 hex 串
  var crcBytes = stringToBytes(genCrc32(plainBytes));
  var padded = padData([].concat(arrayCopy(plainBytes), arrayCopy(crcBytes)));
  var blocks = splitBlocks64(padded);
  // 输出 = 4 字节随机数 + 每块 64 字节密文
  var out = [].concat(arrayCopy(rand4));
  var prev = key;
  for (var i = 0; i < blocks.length; i++) {
    var t = xors(roundTransform(blocks[i]), key);
    var t2 = shifts(t, prev);
    t = xors(t2, prev);
    prev = sboxMap(sboxMap(t));
    copyToBytes(prev, 0, out, 64 * i + 4, 64);
  }
  return base64EncodePrivate(out);
}

// ================================ uuid（module 3） ================================
function uuid(len, radix) {
  var chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".split("");
  var out = [];
  radix = radix || chars.length;
  if (len) {
    for (var i = 0; i < len; i++) out[i] = chars[0 | Math.random() * radix];
  } else {
    var r;
    out[8] = out[13] = out[18] = out[23] = "-";
    out[14] = "4";
    for (var j = 0; j < 36; j++) {
      if (!out[j]) {
        r = 0 | 16 * Math.random();
        out[j] = chars[19 === j ? 3 & r | 8 : r];
      }
    }
  }
  return out.join("");
}

// =============================== cb 生成（_0x62692） ===============================
function getCb() {
  var config = { suffix: "m25b40", code: "vfnv46", pos: [1, 10, 12, 13, 26, 31] };
  var code = config.code;
  var pos = config.pos;
  var raw = uuid(32);
  if (code && pos && Array.isArray(pos)) {
    var chars = raw.split("");
    for (var i = 0; i < pos.length; i++) {
      chars[pos[i]] = code.charAt(i);
    }
    raw = chars.join("");
  }
  return aesEncrypt(raw);
}

// ================================== 导出 ==================================
var api = {
  getCb: getCb,
  aesEncrypt: aesEncrypt,
  genKeyIv: genKeyIv,
  genCrc32: genCrc32,
  uuid: uuid,
  intToBytes: intToBytes,
  hexsToBytes: hexsToBytes,
  hexToByte: hexToByte,
  stringToBytes: stringToBytes,
  toByte: toByte,
  xor: xor,
  xors: xors,
  shifts: shifts,
  copyToBytes: copyToBytes,
  bytesToString: bytesToString,
  base64EncodePrivate: base64EncodePrivate,
  base64Encode: base64Encode,
  base64Decode: base64Decode,
  constants: {
    __SBOX__: __SBOX__,
    __ROUND_KEY__: __ROUND_KEY__,
    __SEED_KEY__: __SEED_KEY__,
    __BASE64_ALPHABET__: __BASE64_ALPHABET__,
    __BASE64_PADDING__: __BASE64_PADDING__
  }
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.YidunCbPure = api;

// node get_cb_pure.js 直接运行时打印一个样例
if (typeof module !== "undefined" && module.exports && typeof require === "function" && require.main === module) {
  var sample = getCb();
  console.log("[cb] ", sample);
  console.log("[len]", sample.length);
}
