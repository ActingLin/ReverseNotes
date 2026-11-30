/**
 * ============================================================================
 * 差分验证：get_cb_pure.js（扣代码版） vs 3_core-optimi.js（原始模块）
 * ============================================================================
 *
 * 思路：
 *   1. 按 "/* module N *\/" 标记从 3_core-optimi.js 中「原样」切出
 *      module 3 / 10 / 25 / 26 / 27 / 58 的函数文本，拼成一个迷你 webpack；
 *   2. 在 Node 中用 window/document shim 跑起来，得到参考实现；
 *   3. 劫持 Math.random 为可控 LCG 序列，两边从同一 seed 开始，
 *      逐项比对 uuid / stringToBytes / genCrc32 / base64 / aes / getCb 的输出。
 *
 * 若所有用例一致，则证明扣代码版与原始 SDK 实现语义等价。
 * ============================================================================
 */

const fs = require('fs');
const vm = require('vm');
const path = require('path');

// ---------------------------------------------------------------------------
// 环境 shim（原模块会访问 window / document）
// ---------------------------------------------------------------------------
global.window = global;
global.document = {
  getElementById: function () {
    return null;
  },
  createElement: function () {
    throw new Error('node-no-dom');
  },
  body: { appendChild: function () {}, removeChild: function () {} }
};

// ---------------------------------------------------------------------------
// 1. 从原始文件中按标记原样提取模块
// ---------------------------------------------------------------------------
const SRC_PATH = path.join(__dirname, '3_core-optimi.js');
const src = fs.readFileSync(SRC_PATH, 'utf8');

const marks = [];
{
  const re = /\/\* module (\d+) \*\//g;
  let m;
  while ((m = re.exec(src))) marks.push({ id: Number(m[1]), index: m.index });
}

function getModuleText(id) {
  const i = marks.findIndex(function (x) {
    return x.id === id;
  });
  if (i < 0) throw new Error('module ' + id + ' not found');
  const start = marks[i].index;
  const end = marks[i + 1].index;
  let text = src.slice(start, end);
  text = text.replace(/^\/\* module \d+ \*\//, ''); // 去掉标记注释
  text = text.replace(/,\s*$/, '');                 // 去掉尾部分隔逗号
  return text;
}

const NEEDED = [3, 10, 25, 26, 27, 58];
const moduleDefs = NEEDED.map(function (id) {
  return 'modules[' + id + '] = ' + getModuleText(id) + ';';
}).join('\n');

const factorySrc =
  '(function(){\n' +
  '  var modules = {};\n' +
  moduleDefs + '\n' +
  '  var cache = {};\n' +
  '  function require(id) {\n' +
  '    if (cache[id]) return cache[id].exports;\n' +
  '    var m = cache[id] = { exports: {} };\n' +
  '    modules[id](m, m.exports, require);\n' +
  '    return m.exports;\n' +
  '  }\n' +
  '  return { require: require };\n' +
  '})()';

const refApi = vm.runInThisContext(factorySrc, { filename: 'ref-modules.js' });
const refRequire = refApi.require;

const refUuid = refRequire(3).uuid;
const refAes = refRequire(10).aes;
const refM26 = refRequire(26);
const refM58 = refRequire(58);

// 参考版 getCb：与源文件 _0x62692（行 7567）逐行一致
function refGetCb() {
  var cfg = { suffix: 'm25b40', code: 'vfnv46', pos: [1, 10, 12, 13, 26, 31] };
  var code = cfg.code;
  var pos = cfg.pos;
  var s = refUuid(32);
  if (code && pos && Array.isArray(pos)) {
    var chars = s.split('');
    for (var i = 0; i < pos.length; i++) {
      chars[pos[i]] = code.charAt(i);
    }
    s = chars.join('');
  }
  return refAes(s);
}

// ---------------------------------------------------------------------------
// 2. 加载扣代码版
// ---------------------------------------------------------------------------
const mine = require('./get_cb_pure.js');

// ---------------------------------------------------------------------------
// 3. 同种子工具（LCG，两边共享同一 Math.random 对象）
// ---------------------------------------------------------------------------
function makeRand(seed) {
  var s = seed >>> 0;
  return function () {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function withSeed(seed, fn) {
  var orig = Math.random;
  Math.random = makeRand(seed);
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}

// ---------------------------------------------------------------------------
// 4. 对比框架
// ---------------------------------------------------------------------------
var pass = 0;
var fail = 0;
var failures = [];

function check(label, a, b) {
  var sa = JSON.stringify(a);
  var sb = JSON.stringify(b);
  if (sa === sb) {
    pass++;
  } else {
    fail++;
    failures.push({ label: label, ref: sa, mine: sb });
  }
}

function checkWithSeed(label, seed, refFn, mineFn) {
  // 两边各自从同一 seed 开始，保证消费的随机序列一致
  var r = withSeed(seed, refFn);
  var m = withSeed(seed, mineFn);
  check(label + ' seed=' + seed, r, m);
}

// ---------------------------------------------------------------------------
// 5. 用例
// ---------------------------------------------------------------------------
console.log('== 原始模块加载成功 ==');
console.log('module 3  keys:', Object.keys(refRequire(3)).length);
console.log('module 10 keys:', Object.keys(refRequire(10)).join(','));
console.log('');

// 5.1 uuid(32)
for (var i = 0; i < 200; i++) {
  checkWithSeed(
    'uuid(32)',
    1000 + i,
    function () {
      return refUuid(32);
    },
    function () {
      return mine.uuid(32);
    }
  );
}

// 5.2 stringToBytes（含 ASCII / 中文 / 特殊字符 / % 边界）
var samples = [
  '',
  'a',
  'vfnv46',
  'ABC123xyz',
  '中文字符测试',
  'hello 世界 %20 %% end',
  '%',
  '%E4%B8%AD',
  '😀 emoji',
  'a'.repeat(200)
];
samples.forEach(function (s, idx) {
  check(
    'stringToBytes sample#' + idx + ' ' + JSON.stringify(s).slice(0, 30),
    refM26.stringToBytes(s),
    mine.stringToBytes(s)
  );
});

// 5.3 bytesToString（逆向）
samples.forEach(function (s, idx) {
  var bytes = refM26.stringToBytes(s);
  check(
    'bytesToString sample#' + idx,
    refM26.bytesToString(bytes),
    mine.bytesToString(bytes)
  );
});

// 5.4 genCrc32（随机字节数组，含负数）
for (var j = 0; j < 100; j++) {
  var bytes = [];
  var len = j % 70;
  var rnd = makeRand(5000 + j);
  for (var k = 0; k < len; k++) bytes.push(Math.floor(rnd() * 256) - 128);
  check('genCrc32 len=' + len + ' #' + j, refM26.genCrc32(bytes), mine.genCrc32(bytes));
}

// 5.5 base64EncodePrivate（随机字节数组）
for (var b = 0; b < 100; b++) {
  var arr = [];
  var n = b % 100;
  var rnd2 = makeRand(7000 + b);
  for (var q = 0; q < n; q++) arr.push(Math.floor(rnd2() * 256) - 128);
  check('base64EncodePrivate len=' + n + ' #' + b, refM58.base64EncodePrivate(arr), mine.base64EncodePrivate(arr));
  check('base64Encode len=' + n + ' #' + b, refM58.base64Encode(arr), mine.base64Encode(arr));
  if (n > 0) {
    var enc = refM58.base64Encode(arr);
    check('base64Decode roundtrip len=' + n + ' #' + b, refM58.base64Decode(enc), mine.base64Decode(enc));
  }
}

// 5.6 aesEncrypt：多种长度（覆盖 padding 边界：len%64 = 60/61/62/63/0）
var plaintexts = [
  '',
  'a',
  'vfnv46',
  '0123456789ABCDEFGHIJKLMNOPQRSTUV', // 32
  'x'.repeat(52),   // 52 + 8(crc) = 60 → padLen 0 边界
  'x'.repeat(53),   // 61 → 跨到 128
  'x'.repeat(56),
  'x'.repeat(60),
  'x'.repeat(100),
  '中文测试中文测试中文测试',
  'hello 世界 %20 %%',
  '😀😀😀'
];
plaintexts.forEach(function (p, idx) {
  for (var t = 0; t < 20; t++) {
    checkWithSeed(
      'aes#' + idx + ' len=' + p.length,
      20000 + idx * 100 + t,
      function () {
        return refAes(p);
      },
      function () {
        return mine.aesEncrypt(p);
      }
    );
  }
});

// 5.7 getCb 整体
for (var g = 0; g < 300; g++) {
  checkWithSeed(
    'getCb',
    30000 + g,
    function () {
      return refGetCb();
    },
    function () {
      return mine.getCb();
    }
  );
}

// 5.8 派生工具：xorEncode 用到的 base64Decode 已在 5.5 覆盖
//      module 26 其余工具（intToBytes / hexsToBytes / hexToByte / copyToBytes）
for (var h = 0; h < 50; h++) {
  check('intToBytes ' + h, refM26.intToBytes(h * 7777777 - 1000000), mine.intToBytes ? mine.intToBytes(h * 7777777 - 1000000) : undefined);
}

// ---------------------------------------------------------------------------
// 6. 结果
// ---------------------------------------------------------------------------
console.log('通过: ' + pass + '  失败: ' + fail);
if (fail > 0) {
  console.log('\n失败详情（前 10 条）：');
  failures.slice(0, 10).forEach(function (f) {
    console.log('\n[' + f.label + ']');
    console.log('  ref : ' + String(f.ref).slice(0, 200));
    console.log('  mine: ' + String(f.mine).slice(0, 200));
  });
  process.exitCode = 1;
} else {
  console.log('\n全部一致：扣代码版与 3_core-optimi.js 原始模块语义等价。');
  var demo = mine.getCb();
  console.log('样例 cb:', demo, '(len=' + demo.length + ')');
}
