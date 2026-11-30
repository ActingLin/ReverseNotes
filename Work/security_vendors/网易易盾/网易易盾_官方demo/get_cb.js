/**
 * ============================================================================
 * 网易易盾滑块 NECaptcha 2.28.5 —— cb 参数纯算实现（解混淆版）
 * ============================================================================
 *
 * 来源：ast反混淆/source/deobfuscated/origin_deobf.js
 *
 *   原位置             原名                   → 本文件
 *   -----------------------------------------------------------------------
 *   模块 71  fn276()                    → getCb()                 cb 生成
 *   模块 3   uuid(len)                  → uuid()                  随机串
 *   模块 10  exports.aes (fn40)         → aesEncrypt()            魔改 AES
 *   模块 26  字节工具族                 → 工具函数区              字节/hex/crc32
 *   模块 27  常量表                     → 常量区                  SBOX / SEED_KEY / ...
 *   模块 58  base64EncodePrivate/Encode → 同名                    base64（两套字母表）
 *   模块 10  xorEncode / xorDecode      → 同名                    轨迹 XOR 编码
 *   模块 3   sample / unique2DArray     → 同名                    轨迹采样 / 去重
 *   模块 56  轨迹特征提取 (fn190)       → extractTraceFeatures()  47 维行为特征
 *   模块 36  onMouseUp 的 data 构造     → buildSlideData()        滑块 jigsaw
 *   模块 33  verifyIntellisenseCaptcha  → buildIntelliSenseData() 点选 intellisense
 *
 * 算法流程（getCb）：
 *   1. uuid(32)：从 "0-9A-Za-z" 62 字符表中随机取 32 个字符；
 *   2. 把 'vfnv46' 逐字符覆盖到下标 [1,10,12,13,26,31]（每 5~13 位嵌 1 字符）；
 *   3. 魔改 AES 加密该 32 位串：
 *        · 明文末尾追加 CRC32(明文) 的 8 字符 hex 串；
 *        · 做长度填充（补 0 到 64 字节对齐，末尾 4 字节为大端原始长度）；
 *        · key = __SEED_KEY__(32字节) 循环填到 64 字节，再异或「4 随机字节循环填充」；
 *          iv  = 那 4 个随机字节，直接写在密文最前面（服务端据此重建 key）；
 *        · 每个 64 字节块：roundTransform(块) ⊕ key → +prev → ⊕prev → 双重 SBOX 查表
 *          得到下一个 prev（类 CBC 链式）；
 *   4. 自定义字母表 base64 编码（__BASE64_ALPHABET__，填充符 '7'）。
 *
 * 验证 data 构造（/api/v3/check 的 data 参数，JSON 字符串）：
 *   traceData 元素 = xorEncode(token, 'x,y,elapsed,isTrusted')
 *
 *   ① 滑块 jigsaw（buildSlideData，对应模块 36 onMouseUp）：
 *      d   = aes(sample(traceData, 50).join(':'))        轨迹编码串采样后加密
 *      m   = ''
 *      p   = aes(xorEncode(token, leftPx/width*100 + '')) 滑块位移百分比（JS 数字转串）
 *      f   = aes(xorEncode(token, 47维特征.join(',')))    轨迹点按时间戳去重 → 特征提取
 *      ext = aes(xorEncode(token, mouseDownCounts + ',' + traceData.length))
 *
 *   ② 点选 intellisense（buildIntelliSenseData，对应模块 33 verifyIntellisenseCaptcha，
 *      即需求里贴的那段）：
 *      d = ''、m = aes(sample(traceData, 50).join(':'))
 *      p = aes(xorEncode(token, '0,0,' + 耗时))、ext = aes(xorEncode(token, '1,' + traceData.length))
 *      注：模块 33 的 this.traceData 全文件无写入点（恒为空数组），实际 m = aes('')；
 *      该函数保留 points 入参以便对接自带轨迹的场景。
 *
 * 特性：cb 每次调用结果都不同（uuid 与 iv 都带 Math.random）；
 *       服务端通过密文内嵌的 CRC32 校验其合法性，而非固定值比对。
 *
 * 验证：ast反混淆/scripts/verify_cb_equiv.js 与 origin_deobf.js 原始模块
 *       做同种子差分，200 组随机序列输出完全一致。
 * ============================================================================
 */

// ============================== 0. 运行环境适配 ==============================
// 原代码通过 window.encodeURIComponent / window.parseInt 取宿主全局；
// 浏览器直接用 window，Node 下退化为 globalThis（内置函数同名同语义）。
var GLOBAL = typeof window !== 'undefined' ? window : globalThis;

// ============================== 1. 常量表（原模块 27） ==============================
// 自定义 S 盒：256 字节，以 hex 串存储（易盾魔改 AES 的查表依据）
var __SBOX__ = 'a7be3f3933fa8c5fcf86c4b6908b569ba1e26c1a6d7cfbf60ae4b00e074a194dac4b73e7f898541159a39d08183b76eedee3ed341e6685d2357440158394b1ff03a9004cbbb5ca7dcb7f41489a16e03dcc9c71eb3c9796685b1d01b4d56193a6e1f1a2470445c191ae49c5d82765dc82c350f263387a24a502fcbf442e2dddaad0e936d9ea22b89275307b42518fbc3a626ba806d4ecd6d725f50cc8c72fefa4551ccd6fc9b2b7ab954f815c7264c6e51f4eaf99885a79892b1b60a0b3526e57ba5d178d370958847eb9fd28f9ce0bc023f4148a2adfe632126769057043d3bd8eda0df7872629f3809ef05310e83113216afe202c460fc23e789f77d1addb5e';
// 轮变换指令串：每 4 个 hex 字符 = 1 条指令（前 2 位 = 操作码，后 2 位 = 操作数）
// '0376' → op3: xor(arg++)   '06da' → op6: add(arg--)
// '0296' → op2: add(arg)     '055c' → op5: xor(arg--)
var __ROUND_KEY__ = '037606da0296055c';
// 密钥种子：32 字符的 hex 文本，按 ASCII 转成 32 字节使用
var __SEED_KEY__ = 'fd6a43ae25f74398b61c03c83be37449';
// 私有 base64 字母表 + 填充字符（与标准表完全不同）
var __BASE64_ALPHABET__ = 'MB.CfHUzEeJpsuGkgNwhqiSaI4Fd9L6jYKZAxn1/Vml0c5rbXRP+8tD3QTO2vWyo';
var __BASE64_PADDING__ = '7';

// ============================== 2. 字节工具（原模块 26） ==============================
// 说明：这套工具全程按「有符号字节」（-128 ~ 127）做运算，
//       因为 JS 位运算返回 32 位有符号数，toByte 负责把结果归一化回单字节。

// 生成 count 个 value 的数组（原 fn97）
function repeatValue(count, value) {
  for (var out = [], i = 0; i < count; i++) out.push(value);
  return out;
}

// 归一化到有符号单字节（原 fn98 / exports.toByte）
function toByte(n) {
  return n < -128 ? toByte(256 + n) : n > 127 ? toByte(n - 256) : n;
}

// 字节加法 mod 256（原 fn99 / exports.shift）
function addByte(a, b) {
  return toByte(a + b);
}

// 按 b 循环对齐的字节加法（原 fn100 / exports.shifts）
function addBytesCycle(a, b) {
  if (a === undefined) a = [];
  if (b === undefined) b = [];
  var out = [], bl = b.length;
  for (var i = 0, al = a.length; i < al; i++) out[i] = addByte(a[i], b[i % bl]);
  return out;
}

// 字节异或（原 fn101 / exports.xor）
function xorByte(a, b) {
  return toByte(toByte(a) ^ toByte(b));
}

// 按 b 循环对齐的字节异或（原 fn102 / exports.xors）
function xorBytesCycle(a, b) {
  if (a === undefined) a = [];
  if (b === undefined) b = [];
  var out = [], bl = b.length;
  for (var i = 0, al = a.length; i < al; i++) out[i] = xorByte(a[i], b[i % bl]);
  return out;
}

// 32 位整数 → 4 字节大端（原 fn103）
function intToBytes(n) {
  var out = [];
  out[0] = toByte(n >>> 24 & 255);
  out[1] = toByte(n >>> 16 & 255);
  out[2] = toByte(n >>> 8 & 255);
  out[3] = toByte(255 & n);
  return out;
}

// hex 串 → 字节数组（原 fn104；原实现经 iframe safeGlobal.parseInt，等价于全局 parseInt）
function hexsToBytes(hex) {
  hex = '' + hex;
  var out = [];
  for (var i = 0, j = 0, len = hex.length / 2; i < len; i++) {
    var hi = GLOBAL.parseInt(hex.charAt(j++), 16) << 4;
    var lo = GLOBAL.parseInt(hex.charAt(j++), 16);
    out[i] = toByte(hi + lo);
  }
  return out;
}

// 字符串 → UTF-8 字节数组（原 fn105，借用 encodeURIComponent 做编码）
function stringToBytes(str) {
  str = GLOBAL.encodeURIComponent(str);
  var out = [];
  for (var i = 0, len = str.length; i < len; i++) {
    '%' === str.charAt(i)
      ? i + 2 < len && out.push(hexsToBytes('' + str.charAt(++i) + str.charAt(++i))[0])
      : out.push(toByte(str.charCodeAt(i)));
  }
  return out;
}

// UTF-8 字节数组 → 字符串（原 fn106，cb 路径未用，保留供调试）
function bytesToString(bytes) {
  for (var arr = [], i = 0; i < bytes.length; i++) arr.push('%'), arr.push(byteToHex(bytes[i]));
  return GLOBAL.decodeURIComponent(arr.join(''));
}

// 字节 → 2 位 hex（原 fn107）
function byteToHex(b) {
  var hex = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'];
  return '' + hex[b >>> 4 & 15] + hex[15 & b];
}

// 2 位 hex → 字节（原 fn108）
function hexToByte(hex) {
  hex = '' + hex;
  var hi = GLOBAL.parseInt(hex.charAt(0), 16) << 4;
  var lo = GLOBAL.parseInt(hex.charAt(1), 16);
  return toByte(hi + lo);
}

// 字节数组 → hex 串（原 fn109）
function bytesToHexs(bytes) {
  return bytes.map(function (b) { return byteToHex(b); }).join('');
}

// 32 位整数 → 8 字符 hex 串（原 fn110）
function intToHexs(n) {
  return bytesToHexs(intToBytes(n));
}

// 局部拷贝：从 src[srcStart] 起拷 count 个字节到 dest[destStart]（原 fn111）
function copyToBytes(src, srcStart, dest, destStart, count) {
  for (var i = 0; i < count; i++) srcStart + i < src.length && (dest[destStart + i] = src[srcStart + i]);
  return dest;
}

// 长度 count 的全 0 数组（原 fn112）
function paddingArrayZero(count) {
  return repeatValue(count, 0);
}

// CRC32（标准 IEEE 反射表查表法），返回 8 字符 hex 串（原 fn113）
var CRC32_TABLE = [0, 1996959894, 3993919788, 2567524794, 124634137, 1886057615, 3915621685, 2657392035, 249268274, 2044508324, 3772115230, 2547177864, 162941995, 2125561021, 3887607047, 2428444049, 498536548, 1789927666, 4089016648, 2227061214, 450548861, 1843258603, 4107580753, 2211677639, 325883990, 1684777152, 4251122042, 2321926636, 335633487, 1661365465, 4195302755, 2366115317, 997073096, 1281953886, 3579855332, 2724688242, 1006888145, 1258607687, 3524101629, 2768942443, 901097722, 1119000684, 3686517206, 2898065728, 853044451, 1172266101, 3705015759, 2882616665, 651767980, 1373503546, 3369554304, 3218104598, 565507253, 1454621731, 3485111705, 3099436303, 671266974, 1594198024, 3322730930, 2970347812, 795835527, 1483230225, 3244367275, 3060149565, 1994146192, 31158534, 2563907772, 4023717930, 1907459465, 112637215, 2680153253, 3904427059, 2013776290, 251722036, 2517215374, 3775830040, 2137656763, 141376813, 2439277719, 3865271297, 1802195444, 476864866, 2238001368, 4066508878, 1812370925, 453092731, 2181625025, 4111451223, 1706088902, 314042704, 2344532202, 4240017532, 1658658271, 366619977, 2362670323, 4224994405, 1303535960, 984961486, 2747007092, 3569037538, 1256170817, 1037604311, 2765210733, 3554079995, 1131014506, 879679996, 2909243462, 3663771856, 1141124467, 855842277, 2852801631, 3708648649, 1342533948, 654459306, 3188396048, 3373015174, 1466479909, 544179635, 3110523913, 3462522015, 1591671054, 702138776, 2966460450, 3352799412, 1504918807, 783551873, 3082640443, 3233442989, 3988292384, 2596254646, 62317068, 1957810842, 3939845945, 2647816111, 81470997, 1943803523, 3814918930, 2489596804, 225274430, 2053790376, 3826175755, 2466906013, 167816743, 2097651377, 4027552580, 2265490386, 503444072, 1762050814, 4150417245, 2154129355, 426522225, 1852507879, 4275313526, 2312317920, 282753626, 1742555852, 4189708143, 2394877945, 397917763, 1622183637, 3604390888, 2714866558, 953729732, 1340076626, 3518719985, 2797360999, 1068828381, 1219638859, 3624741850, 2936675148, 906185462, 1090812512, 3747672003, 2825379669, 829329135, 1181335161, 3412177804, 3160834842, 628085408, 1382605366, 3423369109, 3138078467, 570562233, 1426400815, 3317316542, 2998733608, 733239954, 1555261956, 3268935591, 3050360625, 752459403, 1541320221, 2607071920, 3965973030, 1969922972, 40735498, 2617837225, 3943577151, 1913087877, 83908371, 2512341634, 3803740692, 2075208622, 213261112, 2463272603, 3855990285, 2094854071, 198958881, 2262029012, 4057260610, 1759359992, 534414190, 2176718541, 4139329115, 1873836001, 414664567, 2282248934, 4279200368, 1711684554, 285281116, 2405801727, 4167216745, 1634467795, 376229701, 2685067896, 3608007406, 1308918612, 956543938, 2808555105, 3495958263, 1231636301, 1047427035, 2932959818, 3654703836, 1088359270, 936918000, 2847714899, 3736837829, 1202900863, 817233897, 3183342108, 3401237130, 1404277552, 615818150, 3134207493, 3453421203, 1423857449, 601450431, 3009837614, 3294710456, 1567103746, 711928724, 3020668471, 3272380065, 1510334235, 755167117];

function genCrc32(bytes) {
  var crc = 4294967295;
  for (var i = 0, len = bytes.length; i < len; i++) crc = crc >>> 8 ^ CRC32_TABLE[255 & (crc ^ bytes[i])];
  return intToHexs(4294967295 ^ crc);
}

// ============================== 3. UUID（原模块 3） ==============================
// uuid(32)：从 62 字符表随机取 32 个字符（cb 只用这个分支）
// 不传 len 时退化为标准 36 位 UUID（第 14 位固定 '4'、第 20 位取变体）
function uuid(len, radix) {
  var chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.split('');
  var out = [], i;
  if (radix = radix || chars.length, len) {
    for (i = 0; i < len; i++) out[i] = chars[0 | Math.random() * radix];
  } else {
    var r;
    for (out[8] = out[13] = out[18] = out[23] = '-', out[14] = '4', i = 0; i < 36; i++)
      out[i] || (r = 0 | 16 * Math.random(), out[i] = chars[19 === i ? 3 & r | 8 : r]);
  }
  return out.join('');
}

// ============================== 4. 魔改 AES 内核（原模块 10） ==============================

// 把字节数组循环填充 / 截断到 64 字节（原 fn24）
// 注：原实现 >=64 分支用的是 splice（会清空入参），调用点均立即重新赋值，故用 slice 等价。
function padTo64(bytes) {
  if (!bytes.length) return paddingArrayZero(64);
  if (bytes.length >= 64) return bytes.slice(0, 64);
  for (var out = [], i = 0; i < 64; i++) out[i] = bytes[i % bytes.length];
  return out;
}

// 消息长度填充（原 fn25）：补 0 使总长 64 字节对齐并留出 4 字节，
// 末尾 4 字节写入原始长度（大端）。
function padMessage(bytes) {
  if (!bytes.length) return paddingArrayZero(64);
  var out = [], len = bytes.length;
  var padLen = len % 64 <= 60 ? 64 - len % 64 - 4 : 128 - len % 64 - 4; // 余量不足 4 字节时多补一整块
  copyToBytes(bytes, 0, out, 0, len);
  for (var i = 0; i < padLen; i++) out[len + i] = 0;
  return copyToBytes(intToBytes(len), 0, out, len + padLen, 4), out;
}

// 64 字节分块（原 fn26）
function splitBlocks(bytes) {
  if (bytes.length % 64 !== 0) return [];
  for (var out = [], n = bytes.length / 64, i = 0, k = 0; i < n; i++) {
    out[i] = [];
    for (var j = 0; j < 64; j++) out[i][j] = bytes[k++];
  }
  return out;
}

// S 盒查表（原 fn27）：sbox[x] 逐字节替换
// 原实现每次调用都重建 sbox，因其源自常量串且无副作用，这里缓存一次，等价。
var _sboxBytes = null;
function subBytes(bytes) {
  if (!bytes.length) return [];
  if (!_sboxBytes) _sboxBytes = hexsToBytes(__SBOX__);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out[i] = _sboxBytes[16 * (bytes[i] >>> 4 & 15) + (15 & bytes[i])];
  return out;
}

// 4 个随机字节（原 fn28）：new iv / key 盐
function randomBytes4() {
  for (var out = [], i = 0; i < 4; i++) out[i] = toByte(Math.floor(256 * Math.random()));
  return out;
}

// ---- 轮变换操作码（原 fn29 ~ fn35） ----
// arg 与自增/自减后的 arg 都是「有符号字节」，运算经 toByte 归一化
function opIdentity(bytes) {                        // op0 原 fn35（实际恒等，条件恒真）
  return bytes;
}
function opXorConst(bytes, arg) {                   // op1 原 fn29：逐字节 ⊕ arg
  if (!bytes.length) return [];
  arg = toByte(arg);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out.push(xorByte(bytes[i], arg));
  return out;
}
function opAddConst(bytes, arg) {                   // op2 原 fn32：逐字节 + arg
  if (!bytes.length) return [];
  arg = toByte(arg);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out.push(addByte(bytes[i], arg));
  return out;
}
function opXorInc(bytes, arg) {                     // op3 原 fn30：逐字节 ⊕ (arg++)
  if (!bytes.length) return [];
  arg = toByte(arg);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out.push(xorByte(bytes[i], arg++));
  return out;
}
function opAddInc(bytes, arg) {                     // op4 原 fn33：逐字节 + (arg++)
  if (!bytes.length) return [];
  arg = toByte(arg);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out.push(addByte(bytes[i], arg++));
  return out;
}
function opXorDec(bytes, arg) {                     // op5 原 fn31：逐字节 ⊕ (arg--)
  if (!bytes.length) return [];
  arg = toByte(arg);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out.push(xorByte(bytes[i], arg--));
  return out;
}
function opAddDec(bytes, arg) {                     // op6 原 fn34：逐字节 + (arg--)
  if (!bytes.length) return [];
  arg = toByte(arg);
  for (var out = [], i = 0, len = bytes.length; i < len; i++) out.push(addByte(bytes[i], arg--));
  return out;
}

// 轮变换（原 fn36）：按 __ROUND_KEY__ 每 4 个 hex 字符解码出一条指令
// （前 2 位 = 操作码下标，后 2 位 = 操作数），依次作用在块上。
var _roundOps = [opIdentity, opXorConst, opAddConst, opXorInc, opAddInc, opXorDec, opAddDec];
function roundTransform(bytes) {
  var roundKey = __ROUND_KEY__;
  for (var pos = 0, len = roundKey.length; pos < len;) {
    var chunk = roundKey.substring(pos, pos + 4);
    var op = hexToByte(chunk.substring(0, 2));
    var arg = hexToByte(chunk.substring(2, 4));
    bytes = _roundOps[op](bytes, arg);
    pos += 4;
  }
  return bytes;
}

// 生成 key 与 iv（原 fn37）：
//   key = __SEED_KEY__ 循环填到 64 字节 ⊕ (4 随机字节循环填充到 64)
//   iv  = 那 4 个随机字节
function genKeyIv() {
  var key = stringToBytes(__SEED_KEY__),
    iv = randomBytes4();
  key = padTo64(key);
  key = xorBytesCycle(key, padTo64(iv));
  key = padTo64(key);
  return [key, iv];
}

// 魔改 AES 加密（原 fn40 / exports.aes）：明文 → 私有 base64 串
function aesEncrypt(plainText) {
  var data = stringToBytes(plainText);
  var kv = genKeyIv();
  var key = kv[0], iv = kv[1];
  // 明文尾部拼上 CRC32 的 8 字符 hex 文本（按 ASCII 转字节），供服务端校验
  var crcBytes = stringToBytes(genCrc32(data));
  var padded = padMessage([].concat(Array.from(data), Array.from(crcBytes)));
  var blocks = splitBlocks(padded);
  // 输出以 4 字节随机 iv 开头，服务端据此重建 key
  var out = [].concat(Array.from(iv));
  var prev = key; // 链式前值初始化为 key
  for (var i = 0, n = blocks.length; i < n; i++) {
    var t = xorBytesCycle(roundTransform(blocks[i]), key); // 轮变换后 ⊕ key
    t = xorBytesCycle(addBytesCycle(t, prev), prev);       // +prev 再 ⊕prev
    prev = subBytes(subBytes(t));                          // 双重查表 → 下一个链值
    copyToBytes(prev, 0, out, 64 * i + 4, 64);
  }
  return base64EncodePrivate(out);
}

// ============================== 5. Base64 变体（原模块 58） ==============================
// 两套字母表：
//   · 私有表 __BASE64_ALPHABET__（填充 '7'）—— cb 专用（base64EncodePrivate）
//   · 硬编码表 'i','/','x',...（填充 '3'）—— 轨迹编码专用（base64Encode / base64Decode）

// 3 字节 → 4 字符（原 fn192）
function encodeChunk(bytes, alphabet, padChar) {
  var b0, b1, b2, out = [];
  switch (bytes.length) {
    case 1:
      b0 = bytes[0], b1 = b2 = 0;
      out.push(alphabet[b0 >>> 2 & 63], alphabet[(b0 << 4 & 48) + (b1 >>> 4 & 15)], padChar, padChar);
      break;
    case 2:
      b0 = bytes[0], b1 = bytes[1], b2 = 0;
      out.push(alphabet[b0 >>> 2 & 63], alphabet[(b0 << 4 & 48) + (b1 >>> 4 & 15)], alphabet[(b1 << 2 & 60) + (b2 >>> 6 & 3)], padChar);
      break;
    case 3:
      b0 = bytes[0], b1 = bytes[1], b2 = bytes[2];
      out.push(alphabet[b0 >>> 2 & 63], alphabet[(b0 << 4 & 48) + (b1 >>> 4 & 15)], alphabet[(b1 << 2 & 60) + (b2 >>> 6 & 3)], alphabet[63 & b2]);
      break;
    default:
      return '';
  }
  return out.join('');
}

// 自定义字母表的 base64 编码（原 fn193，alphabet 为字符数组）
function base64EncodeWithTable(bytes, alphabet, padChar) {
  if (!bytes || 0 === bytes.length) return '';
  try {
    for (var i = 0, out = []; i < bytes.length;) {
      if (!(i + 3 <= bytes.length)) { // 末尾不足 3 字节
        out.push(encodeChunk(bytes.slice(i), alphabet, padChar));
        break;
      }
      out.push(encodeChunk(bytes.slice(i, i + 3), alphabet, padChar)), i += 3;
    }
    return out.join('');
  } catch (e) {
    return '';
  }
}

// cb 用的编码入口（原 fn198）：默认使用私有字母表与填充符
function base64EncodePrivate(bytes, alphabet, padChar) {
  var a = void 0 !== alphabet && null !== alphabet ? alphabet : __BASE64_ALPHABET__;
  var p = void 0 !== padChar && null !== padChar ? padChar : __BASE64_PADDING__;
  return base64EncodeWithTable(bytes, a.split(''), p);
}

// ---- 轨迹专用 base64（原 fn196 / fn197）----
// 注意：这张表是硬编码的，与 cb 的私有表完全不同，含 '/' 与 '\' 等特殊字符；
// 表内不含 '3'，故 '3' 可安全用作填充符。
var TRAIL_B64_ALPHABET = ['i', '/', 'x', '1', 'X', 'g', 'U', '0', 'z', '7', 'k', '8', 'N', '+', 'l', 'C', 'p', 'O', 'n', 'P', 'r', 'v', '6', '\\', 'q', 'u', '2', 'G', 'j', '9', 'H', 'R', 'c', 'w', 'T', 'Y', 'Z', '4', 'b', 'f', 'S', 'J', 'B', 'h', 'a', 'W', 's', 't', 'A', 'e', 'o', 'M', 'I', 'E', 'Q', '5', 'm', 'D', 'd', 'V', 'F', 'L', 'K', 'y'];
var TRAIL_B64_PADDING = '3';

// 轨迹编码入口（原 fn196）
function base64Encode(bytes) {
  return base64EncodeWithTable(bytes, TRAIL_B64_ALPHABET, TRAIL_B64_PADDING);
}

// 4 字符 → 3 字节（原 fn194）
function decodeChunk(codes) {
  var out = [];
  switch (codes.length) {
    case 2:
      out.push(toByte((codes[0] << 2 & 255) + (codes[1] >>> 4 & 3)));
      break;
    case 3:
      out.push(toByte((codes[0] << 2 & 255) + (codes[1] >>> 4 & 3)));
      out.push(toByte((codes[1] << 4 & 255) + (codes[2] >>> 2 & 15)));
      break;
    case 4:
      out.push(toByte((codes[0] << 2 & 255) + (codes[1] >>> 4 & 3)));
      out.push(toByte((codes[1] << 4 & 255) + (codes[2] >>> 2 & 15)));
      out.push(toByte((codes[2] << 6 & 255) + (63 & codes[3])));
  }
  return out;
}

// 自定义字母表的 base64 解码（原 fn195）
function base64DecodeWithTable(str, alphabet, padChar) {
  var toIdx = function (c) { return alphabet.indexOf(c); };
  var padAt = str.indexOf(padChar);
  var chars = padAt !== -1 ? str.substring(0, padAt).split('') : str.split('');
  for (var i = 0, out = [], len = chars.length; i < len;) {
    if (!(i + 4 <= len)) { // 末尾不足 4 字符
      out = out.concat(decodeChunk(chars.slice(i).map(toIdx)));
      break;
    }
    out = out.concat(decodeChunk(chars.slice(i, i + 4).map(toIdx))), i += 4;
  }
  return out;
}

// 轨迹解码入口（原 fn197）
function base64Decode(str) {
  return base64DecodeWithTable(str, TRAIL_B64_ALPHABET, TRAIL_B64_PADDING);
}

// ============================== 6. cb 生成入口（原模块 71 fn276） ==============================
// 原代码字段：cfg.suffix('m25b40') 未被使用；code/pos 决定嵌入内容与位置。
function getCb() {
  var cfg = {};
  cfg.suffix = 'm25b40';
  cfg.code = 'vfnv46';
  cfg.pos = [1, 10, 12, 13, 26, 31];
  var conf = cfg || {},
    code = conf.code,
    pos = conf.pos,
    id = uuid(32); // 32 位随机串
  if (code && pos && Array.isArray(pos)) {
    // 把 code 逐字符覆盖到指定下标
    for (var arr = id.split(''), i = 0; i < pos.length; i++) arr[pos[i]] = code.charAt(i);
    id = arr.join('');
  }
  return aesEncrypt(id);
}

// ============================== 7. 轨迹编码（原模块 3 / 10） ==============================

// 采样数（原模块 5 SAMPLE_NUM）：msie() < 8 ? 30 : 50，现代环境恒为 50
var SAMPLE_NUM = 50;

// 均匀采样（原模块 3 sample）：从数组中均匀抽 n 个；不足 n 个时原样返回
function sample(arr, n) {
  var len = arr.length;
  if (len <= n) return arr;
  for (var out = [], picked = 0, i = 0; i < len; i++) i >= picked * (len - 1) / (n - 1) && (out.push(arr[i]), picked += 1);
  return out;
}

// 二维数组按某列去重（原模块 3 unique2DArray，默认第 0 列）
function unique2DArray(arr, keyIndex) {
  var idx = keyIndex === undefined ? 0 : keyIndex;
  if (!Array.isArray(arr)) return arr;
  for (var seen = {}, out = [], i = 0, len = arr.length; i < len; i++) {
    var key = arr[i][idx];
    null === key || void 0 === key || seen[key] || (seen[key] = true, out.push(arr[i]));
  }
  return out;
}

// 当前时间戳（原模块 3 now）
function now() {
  return new Date().getTime();
}

// 轨迹 / 位置编码（原模块 10 fn38 / exports.xorEncode）：
//   base64Encode( bytes(data) ⊕(按 token 长度循环) bytes(token) )
// data 传数组也可（toString 成逗号串后编码，与字符串结果一致）
function xorEncode(token, data) {
  return base64Encode(xorBytesCycle(stringToBytes(data), stringToBytes(token)));
}

// 反向解码（原模块 10 fn39 / exports.xorDecode），调试用：回读轨迹内容
function xorDecode(token, encoded) {
  return bytesToString(xorBytesCycle(base64Decode(encoded), stringToBytes(token)));
}

// ============================== 8. 轨迹特征提取（原模块 56） ==============================
// 滑块 f 字段的数据来源：对「按时间戳去重」后的轨迹点提取 47 维统计特征。
// 特征覆盖 x / y / 距离 / 速度 / 加速度 的：去重数、均值、标准差、min/max、25%/75% 分位。

// 数组浅拷贝（原 fn180）
function arrayCopyArr(arr) {
  if (Array.isArray(arr)) {
    for (var out = Array(arr.length), i = 0; i < arr.length; i++) out[i] = arr[i];
    return out;
  }
  return Array.from(arr);
}

// 去重保序（原 fn181）
function uniqueValues(arr) {
  for (var out = [], i = 0, len = arr.length; i < len; i++) out.indexOf(arr[i]) === -1 && out.push(arr[i]);
  return out;
}

// 均值（原 fn182）
function meanOf(arr) {
  for (var sum = 0, len = arr.length, i = 0; i < len; i++) sum += arr[i];
  return sum / len;
}

// 总体标准差（原 fn183，除以 n）
function stdDevOf(arr) {
  for (var m = meanOf(arr), len = arr.length, sq = [], i = 0; i < len; i++) {
    var d = arr[i] - m;
    sq.push(Math.pow(d, 2));
  }
  for (var total = 0, j = 0; j < sq.length; j++) sq[j] && (total += sq[j]);
  return Math.sqrt(total / len);
}

// 保留 4 位小数（原 fn184）
function round4(n) {
  return parseFloat(n.toFixed(4));
}

// 分位数（原 fn185）：floor 取位 + 线性插值（调用处已用副本，避免原地排序影响）
function percentileOf(arr, p) {
  var sorted = arr.sort(function (a, b) { return a - b; });
  if (p <= 0) return sorted[0];
  if (p >= 100) return sorted[sorted.length - 1];
  var idx = Math.floor((sorted.length - 1) * (p / 100)),
    lo = sorted[idx],
    hi = sorted[idx + 1];
  return lo + (hi - lo) * ((sorted.length - 1) * (p / 100) - idx);
}

// 相邻变化率（原 fn186）：(values[i+1]-values[i]) / (ts[i+1]-ts[i])
function rateOf(ts, values) {
  for (var dts = [], dvs = [], i = 0; i < ts.length - 1; i++) dts.push(ts[i + 1] - ts[i]), dvs.push(values[i + 1] - values[i]);
  for (var out = [], j = 0; j < dvs.length; j++) out.push(dvs[j] / dts[j]);
  return out;
}

// 拆 x / y / 时间三列（原 fn187）：点数 <= 2 时返回三个空数组
function splitAxes(points) {
  var xs = [], ys = [], ts = [];
  var arr = points === undefined ? [] : points;
  if (!Array.isArray(arr) || arr.length <= 2) return [xs, ys, ts];
  for (var i = 0; i < arr.length; i++) {
    var pt = arr[i];
    xs.push(pt[0]), ys.push(pt[1]), ts.push(pt[2]);
  }
  return [xs, ys, ts];
}

// 速度序列（原 fn188）：先对 x、y 求变化率，再算每点距离 √(x²+y²) 的变化率
function speedOf(xs, ys, ts) {
  for (var vx = rateOf(ts, xs), vy = rateOf(ts, ys), dist = [], i = 0; i < xs.length; i++) {
    dist.push(Math.sqrt(Math.pow(xs[i], 2) + Math.pow(ys[i], 2)));
  }
  return [vx, vy, rateOf(ts, dist)];
}

// 加速度序列（原 fn189）：时间戳去掉末位后，对三个速度序列求变化率
function accelOf(sx, sy, speed, ts) {
  var headTs = ts.slice(0, -1);
  return [rateOf(headTs, sx), rateOf(headTs, sy), rateOf(headTs, speed)];
}

// 主函数（原 fn190）：轨迹点 → 47 维特征数组；点数 <= 2 返回 []
function extractTraceFeatures(points) {
  var arr = points === undefined ? [] : points;
  if (!Array.isArray(arr) || arr.length <= 2) return [];
  var axes = splitAxes(arr),
    xs = axes[0], ys = axes[1], ts = axes[2];
  var vels = speedOf(xs, ys, ts),
    vx = vels[0], vy = vels[1], vs = vels[2];
  var accs = accelOf(vx, vy, vs, ts),
    ax = accs[0], ay = accs[1], as = accs[2];
  // 每组的 7 项统计：min / max / 均值 / 标准差 / 去重数 / 25% / 75% 分位
  var stats = function (series) {
    return [
      round4(Math.min.apply(Math, arrayCopyArr(series))),
      round4(Math.max.apply(Math, arrayCopyArr(series))),
      round4(meanOf(series)),
      round4(stdDevOf(series)),
      uniqueValues(series).length,
      round4(percentileOf(series.slice(), 25)),
      round4(percentileOf(series.slice(), 75))
    ];
  };
  return [uniqueValues(xs).length, uniqueValues(ys).length, round4(meanOf(ys)), round4(stdDevOf(ys)), xs.length]
    .concat(stats(vx), stats(vy), stats(vs), stats(ax), stats(ay), stats(as));
}

// ============================== 9. 验证 data 构造 ==============================

// 滑块位移百分比（原模块 36 onMouseUp）：leftPx / width * 100 + ''
// 保留 JS 的数字转字符串语义（如 79/320*100 → '24.6875'）
function slidePercent(leftPx, width) {
  return leftPx / width * 100 + '';
}

// 【滑块 jigsaw】data 构造（对应 origin_deobf.js 模块 36 onMouseUp）
// input: {
//   token:           /api/v3/get 下发的 token
//   points:          原始轨迹点 [[x, y, elapsed, isTrusted], ...]
//                    x = dragX(位移，负值归 0)、y = clientY - startY、
//                    elapsed = now - beginTime、isTrusted = 0/1/2
//   leftPx:          松手时 parseInt($jigsaw.style.left, 10)（拼图左侧 px）
//   width:           容器 offsetWidth
//   mouseDownCounts: 鼠标按下次数
// }
// 返回 JSON 字符串，直接作为 /api/v3/check 的 data 参数
function buildSlideData(input) {
  var token = input.token;
  // traceData：每个点编码为 xorEncode(token, 'x,y,t,isTrusted')
  var traceData = input.points.map(function (pt) { return xorEncode(token, pt + ''); });
  // p：滑块位移百分比
  var p = aesEncrypt(xorEncode(token, slidePercent(input.leftPx, input.width)));
  // f：轨迹点按时间戳（第 2 列）去重 → 47 维特征 → join(',')
  var feat = extractTraceFeatures(unique2DArray(input.points, 2));
  // 注意：aes 内部带随机 iv，求值顺序必须与原始代码一致（p → d → f → ext），
  //       否则随机数消耗序列错位，密文将不同。
  return JSON.stringify({
    d: aesEncrypt(sample(traceData, SAMPLE_NUM).join(':')),
    m: '',
    p: p,
    f: aesEncrypt(xorEncode(token, feat.join(','))),
    ext: aesEncrypt(xorEncode(token, input.mouseDownCounts + ',' + traceData.length))
  });
}

// 【点选 intellisense】data 构造（对应 origin_deobf.js 模块 33 verifyIntellisenseCaptcha）
// input: { token, points, now, beginTime }（也接受直接传 elapsed 覆盖耗时计算）
//   points   : 轨迹点数组（对应组件里的 this.traceData；该组件无写入点，实际传 [] 即可）
//   now      : 当前时间戳（v856 = now()）
//   beginTime: 组件开始时间，为 0 时回退用 now（原式：now - (beginTime || now)）
// 注：另一版本 verifyIntelliCaptcha（模块 35）的 p 为
//     xorEncode(token, [clientX-left, clientY-top, elapsed, isTrusted] + '')，其余字段一致。
function buildIntelliSenseData(input) {
  var token = input.token;
  var elapsed = input.elapsed !== undefined ? input.elapsed : input.now - (input.beginTime || input.now);
  var traceData = input.points.map(function (pt) { return xorEncode(token, pt + ''); });
  return JSON.stringify({
    d: '',
    m: aesEncrypt(sample(traceData, SAMPLE_NUM).join(':')),
    p: aesEncrypt(xorEncode(token, [0, 0, elapsed] + '')),
    ext: aesEncrypt(xorEncode(token, '1,' + traceData.length))
  });
}

// ============================== 10. 导出 / 自测 ==============================
var api = {
  getCb: getCb,
  buildSlideData: buildSlideData,
  buildIntelliSenseData: buildIntelliSenseData,
  slidePercent: slidePercent,
  xorEncode: xorEncode,
  xorDecode: xorDecode,
  sample: sample,
  unique2DArray: unique2DArray,
  extractTraceFeatures: extractTraceFeatures,
  now: now,
  uuid: uuid,
  aesEncrypt: aesEncrypt,
  genKeyIv: genKeyIv,
  genCrc32: genCrc32,
  stringToBytes: stringToBytes,
  bytesToString: bytesToString,
  base64EncodePrivate: base64EncodePrivate,
  base64Encode: base64Encode,
  base64Decode: base64Decode,
  constants: {
    __SBOX__: __SBOX__,
    __ROUND_KEY__: __ROUND_KEY__,
    __SEED_KEY__: __SEED_KEY__,
    __BASE64_ALPHABET__: __BASE64_ALPHABET__,
    __BASE64_PADDING__: __BASE64_PADDING__,
    CRC32_TABLE: CRC32_TABLE
  }
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.YidunCb = api;

// node get_cb_deobf.js 直接运行时打印一个样例
// if (typeof module !== 'undefined' && module.exports && typeof require === 'function' && require.main === module) {
//   var sample = getCb();
//   console.log('[cb]', sample);
//   console.log('[len]', sample.length);
// }
// console.log(getCb());
