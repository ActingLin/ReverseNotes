/**
 * verify_cb_equiv.js —— 差分验证：get_cb_deobf.js 与 origin_deobf.js 原始模块等价
 *
 * 原理：
 *   1. 从 origin_deobf.js 中「机械抽取」模块 3/5/10/25/26/27/56/58 与 fn276 原文、
 *      以及 buildSlideData / buildIntelliSenseData 对应的原始表达式（照抄模块 36/33）；
 *   2. 在 vm 沙箱里组装 mini-bundle（补 window/navigator/document stub）；
 *   3. 逐项对比：常量表 → cb → xorEncode/Decode → sample/unique2DArray →
 *      特征提取 → buildSlideData / buildIntelliSenseData（随机路径注入同种子 LCG）；
 *
 *   因为 uuid / iv / key 盐都要消耗随机数，随机调用序列必须与算法步骤完全一致
 *   才能得到相同结果 —— 该测试同时覆盖了算法步骤顺序的等价性。
 *
 * 用法：node ast反混淆/scripts/verify_cb_equiv.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');                       // ast反混淆/
const ORIG_PATH = path.join(ROOT, 'source', 'deobfuscated', 'origin_deobf.js');
const TARGET_PATH = path.join(ROOT, '..', 'get_cb_deobf.js');  // 网易易盾（滑块）/get_cb_deobf.js

const src = fs.readFileSync(ORIG_PATH, 'utf8');

// ---------- 1. 机械抽取原始模块（不改一个字符） ----------
function extractModule(id) {
  const marker = `/* module ${id} */function (module, exports`;
  const at = src.indexOf(marker);
  if (at === -1) throw new Error('找不到模块 ' + id);
  const fnStart = at + marker.length - 'function (module, exports'.length;
  const next = src.indexOf('\n  }, /* module ', fnStart);
  if (next === -1) throw new Error('模块 ' + id + ' 后找不到边界');
  return src.slice(fnStart, next + 4); // 含结尾 '  }'
}

const NEEDED = [3, 5, 10, 25, 26, 27, 56, 58];
const moduleSrc = {};
for (const id of NEEDED) moduleSrc[id] = extractModule(id);

// ---------- 2. 抽取 fn276 原文 ----------
const f276At = src.indexOf('function fn276() {');
if (f276At === -1) throw new Error('找不到 fn276');
const f276End = src.indexOf('\n    }', f276At);
const fn276Src = src.slice(f276At, f276End + 6);

// ---------- 3. 组装 mini-bundle ----------
function seedPrngSource(seed) {
  return `(function () {
  var s = ${seed >>> 0};
  return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
})()`;
}

function buildOrigBundle() {
  return `
var window = globalThis;
var navigator = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36' };
var document = {
  getElementById: function () { return null; },
  createElement: function () { return { setAttribute: function () {}, style: {} }; },
  body: { appendChild: function () {}, removeChild: function () {} }
};
var __modules = {
${NEEDED.map((id) => `  ${id}: ${moduleSrc[id]}`).join(',\n')}
};
var __cache = {};
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  var m = __cache[id] = { exports: {} };
  __modules[id].call(m.exports, m, m.exports, __require);
  return m.exports;
}
var __m3 = __require(3), __m5 = __require(5), __m10 = __require(10), __m56 = __require(56);
var v2396 = __m3, v2399 = __m10.aes;
${fn276Src}

// ---- 模块 36 onMouseUp 的 data 构造（照抄表达式，仅补入参）----
function __origBuildSlideData(input) {
  var token = input.token;
  var traceData = input.points.map(function (pt) { return __m10.xorEncode(token, pt + ''); });
  var v1199 = __m3.sample(traceData, __m5.SAMPLE_NUM);
  var v1201 = __m10.aes(__m10.xorEncode(token, input.leftPx / input.width * 100 + ''));
  var v1202 = __m56(__m3.unique2DArray(input.points, 2));
  return JSON.stringify({
    'd': __m10.aes(v1199.join(':')),
    'm': '',
    'p': v1201,
    'f': __m10.aes(__m10.xorEncode(token, v1202.join(','))),
    'ext': __m10.aes(__m10.xorEncode(token, input.mouseDownCounts + ',' + traceData.length))
  });
}

// ---- 模块 33 verifyIntellisenseCaptcha 的 data 构造（照抄表达式）----
function __origBuildIntelliSenseData(input) {
  var v855 = input.token,
    v856 = input.now,
    v857 = __m10.xorEncode(v855, [0, 0, v856 - (input.beginTime || v856)] + ''),
    v858 = input.points.map(function (p543) { return __m10.xorEncode(v855, p543); });
  return JSON.stringify({
    'd': '',
    'm': __m10.aes(__m3.sample(v858, __m5.SAMPLE_NUM).join(':')),
    'p': __m10.aes(v857),
    'ext': __m10.aes(__m10.xorEncode(v855, '1,' + v858.length))
  });
}

var __orig = {
  SAMPLE_NUM: __m5.SAMPLE_NUM,
  getCb: function () { return fn276(); },
  xorEncode: __m10.xorEncode,
  xorDecode: __m10.xorDecode,
  sample: __m3.sample,
  unique2DArray: __m3.unique2DArray,
  extractTraceFeatures: __m56,
  buildSlideData: __origBuildSlideData,
  buildIntelliSenseData: __origBuildIntelliSenseData
};
`;
}

const ctx = vm.createContext({ console });
vm.runInContext(buildOrigBundle(), ctx, { filename: 'orig-mini-bundle.js' });
const orig = ctx.__orig;

// ---------- 4. 解混淆版 ----------
const deobf = require(TARGET_PATH);
const ORIG_RANDOM = Math.random;

function makePrng(seed) {
  let s = seed >>> 0;
  return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// 打桩随机数后调用：target 为 'orig' 时桩在 vm 内，'deobf' 时桩在全局
function withSeed(seed, target, fn) {
  if (target === 'orig') {
    vm.runInContext('Math.random = ' + seedPrngSource(seed) + ';', ctx);
    return fn();
  }
  Math.random = makePrng(seed);
  try {
    return fn();
  } finally {
    Math.random = ORIG_RANDOM;
  }
}

// ---------- 5. 随机测试数据 ----------
function randomToken(rnd) {
  const chars = '0123456789abcdef';
  let t = '';
  for (let i = 0; i < 32; i++) t += chars[Math.floor(rnd() * 16)];
  return t;
}

function randomPoints(rnd, n) {
  const pts = [];
  let t = 0, x = 0;
  for (let i = 0; i < n; i++) {
    t += 1 + Math.floor(rnd() * 60);
    x += Math.floor(rnd() * 12);
    const r = rnd();
    pts.push([x, Math.floor(rnd() * 9) - 4, t, r < 0.3 ? 0 : r < 0.6 ? 1 : 2]);
  }
  return pts;
}

// ---------- 6. 对比 ----------
const failures = [];
let checks = 0;

function check(label, a, b) {
  checks++;
  if (a !== b) {
    failures.push({ label, a: String(a), b: String(b) });
  }
}

// 6.1 常量表
function checkConstants() {
  const c = deobf.constants;
  const pick = (re) => {
    const m = src.match(re);
    if (!m) throw new Error('常量抽取失败: ' + re);
    return m[1];
  };
  const pairs = [
    ['__SBOX__', c.__SBOX__, pick(/__SBOX__ = '([0-9a-f]+)'/)],
    ['__ROUND_KEY__', c.__ROUND_KEY__, pick(/__ROUND_KEY__ = '([0-9a-f]+)'/)],
    ['__SEED_KEY__', c.__SEED_KEY__, pick(/__SEED_KEY__ = '([0-9a-f]+)'/)],
    ['__BASE64_ALPHABET__', c.__BASE64_ALPHABET__, pick(/__BASE64_ALPHABET__ = '([^']+)'/)],
    ['__BASE64_PADDING__', c.__BASE64_PADDING__, pick(/__BASE64_PADDING__ = '([^']+)'/)],
    ['SAMPLE_NUM', String(orig.SAMPLE_NUM), String(50)],
    ['CRC32_TABLE', JSON.stringify(c.CRC32_TABLE), JSON.stringify(JSON.parse(pick(/arr35 = (\[[^\]]+\])/)))]
  ];
  let ok = true;
  for (const [name, mine, o] of pairs) {
    const same = mine === o;
    ok = ok && same;
    console.log(`  ${same ? 'PASS' : 'FAIL'}  ${name}`);
  }
  return ok;
}

// 6.2 getCb（同种子随机路径）
const CB_ROUNDS = 200;
for (let seed = 1; seed <= CB_ROUNDS; seed++) {
  const a = withSeed(seed, 'orig', () => orig.getCb());
  const b = withSeed(seed, 'deobf', () => deobf.getCb());
  check('getCb#' + seed, a, b);
}

// 6.3 xorEncode / xorDecode（无随机，含中文与多字节样本）
{
  const rnd = makePrng(999);
  for (let i = 0; i < 60; i++) {
    const token = randomToken(rnd);
    const data = i % 5 === 0
      ? '测试中文轨迹,' + i + ',123'
      : randomPoints(rnd, 1 + Math.floor(rnd() * 8)).map((p) => p + '').join('|');
    const a = orig.xorEncode(token, data);
    const b = deobf.xorEncode(token, data);
    check('xorEncode#' + i, a, b);
    check('xorDecode#' + i, orig.xorDecode(token, a), deobf.xorDecode(token, b));
    check('xorRoundTrip#' + i, deobf.xorDecode(token, b), data);
  }
}

// 6.4 sample / unique2DArray（含时间戳重复样本）
{
  const rnd = makePrng(4242);
  for (let i = 0; i < 60; i++) {
    const n = 1 + Math.floor(rnd() * 120);
    const arr = [];
    for (let j = 0; j < n; j++) arr.push('p' + Math.floor(rnd() * 200));
    const limit = 1 + Math.floor(rnd() * 60);
    check('sample#' + i, JSON.stringify(orig.sample(arr, limit)), JSON.stringify(deobf.sample(arr, limit)));

    const pts = randomPoints(rnd, n);
    // 制造时间戳重复：把每 3 个点的第 3 列改成同值
    if (i % 2 === 0) pts.forEach((p, j) => { p[2] = Math.floor(j / 3) * 10; });
    const keyIdx = Math.floor(rnd() * 3);
    check('unique2DArray#' + i,
      JSON.stringify(orig.unique2DArray(pts, keyIdx)),
      JSON.stringify(deobf.unique2DArray(pts, keyIdx)));
  }
}

// 6.5 轨迹特征提取（含点数 <= 2 的边界）
{
  const rnd = makePrng(31337);
  for (let i = 0; i < 60; i++) {
    const n = i < 3 ? i : 3 + Math.floor(rnd() * 100); // 前 3 组覆盖 0/1/2 个点
    const pts = randomPoints(rnd, n);
    check('features#' + i,
      JSON.stringify(orig.extractTraceFeatures(pts)),
      JSON.stringify(deobf.extractTraceFeatures(pts)));
  }
}

// 6.6 buildSlideData（同种子随机路径）
const SLIDE_ROUNDS = 50;
for (let seed = 1; seed <= SLIDE_ROUNDS; seed++) {
  const irnd = makePrng(seed * 7919);
  const input = {
    token: randomToken(irnd),
    points: randomPoints(irnd, 5 + Math.floor(irnd() * 80)),
    leftPx: Math.floor(irnd() * 200),
    width: 300 + Math.floor(irnd() * 60),
    mouseDownCounts: 1 + Math.floor(irnd() * 3)
  };
  const a = withSeed(seed, 'orig', () => orig.buildSlideData(input));
  const b = withSeed(seed, 'deobf', () => deobf.buildSlideData(input));
  check('buildSlideData#' + seed, a, b);
}

// 6.7 buildIntelliSenseData（同种子随机路径）
const INTELLI_ROUNDS = 50;
for (let seed = 1; seed <= INTELLI_ROUNDS; seed++) {
  const irnd = makePrng(seed * 104729);
  const input = {
    token: randomToken(irnd),
    points: randomPoints(irnd, Math.floor(irnd() * 40)),
    now: 1791804804800 + Math.floor(irnd() * 100000),
    beginTime: irnd() < 0.5 ? 0 : 1791804800000
  };
  const a = withSeed(seed, 'orig', () => orig.buildIntelliSenseData(input));
  const b = withSeed(seed, 'deobf', () => deobf.buildIntelliSenseData(input));
  check('buildIntelliSenseData#' + seed, a, b);
}

// ---------- 7. 输出 ----------
console.log('\n===== 常量表对比 =====');
const constOk = checkConstants();

console.log('\n===== 差分结果 =====');
const pass = checks - failures.length;
console.log(`  ${pass}/${checks} 项一致` + (failures.length ? `，${failures.length} 项不一致` : '，全部通过'));
for (const f of failures.slice(0, 5)) {
  console.log(`  MISMATCH ${f.label}\n    orig  : ${f.a.slice(0, 120)}\n    deobf : ${f.b.slice(0, 120)}`);
}

if (failures.length === 0 && constOk) {
  console.log('\n结论：get_cb_deobf.js 与 origin_deobf.js 原始模块等价 (PASS)');
  process.exit(0);
} else {
  console.log('\n结论：存在差异 (FAIL)');
  process.exit(1);
}
