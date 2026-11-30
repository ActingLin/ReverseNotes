/**
 * ============================================================================
 * 差分验证：get_data.js（滑块 jigsaw data 扣代码版） vs 3_core-optimi.js 原始模块
 * ============================================================================
 *
 * 做法与 verify_cb_equiv.js 相同：
 *   1. 按 "/* module N *\/" 标记原样切出 module 3 / 10 / 25 / 26 / 27 / 56 / 58；
 *   2. 拼迷你 webpack，在 Node + window/document shim 下运行参考实现；
 *   3. 同种子 LCG 打桩 Math.random，逐项对比：
 *      xorEncode / xorDecode / sample / unique2DArray /
 *      extractTraceFeatures（47 维）/ buildCheckData（p→d→f→ext 求值顺序）
 *
 * 对应源码：module 36 onMouseUp（3_core-optimi.js 行 3763-3782）
 * ============================================================================
 */

const fs = require('fs');
const vm = require('vm');
const path = require('path');

// ---------------------------------------------------------------------------
// 环境 shim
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
// 1. 原样切模块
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
  let text = src.slice(marks[i].index, marks[i + 1].index);
  text = text.replace(/^\/\* module \d+ \*\//, '');
  text = text.replace(/,\s*$/, '');
  return text;
}

const NEEDED = [3, 10, 25, 26, 27, 56, 58];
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

const refM3 = refRequire(3);
const refM10 = refRequire(10);
const refM56 = refRequire(56);
const refSample = refM3.sample;
const refUnique = refM3.unique2DArray;
const refXorEncode = refM10.xorEncode;
const refXorDecode = refM10.xorDecode;
const refAes = refM10.aes;
const refExtract = refM56;

// 参考版 data 组装：与 module 36 onMouseUp（3763-3782）逐行一致
// 求值顺序：p → d → f → ext
function refBuildCheckData(options) {
  var token = options.token;
  var atomTraceData = options.atomTraceData || [];
  var sampleNum = options.sampleNum || 50;
  var mouseDownCounts = options.mouseDownCounts || 0;
  var traceData = [];
  for (var i = 0; i < atomTraceData.length; i++) {
    traceData.push(refXorEncode(token, atomTraceData[i] + ''));
  }
  var percent = parseInt(options.left, 10) / options.width * 100 + '';
  var p = refAes(refXorEncode(token, percent));
  var d = refAes(refSample(traceData, sampleNum).join(':'));
  var f = refAes(refXorEncode(token, refExtract(refUnique(atomTraceData, 2)).join(',')));
  var ext = refAes(refXorEncode(token, mouseDownCounts + ',' + traceData.length));
  return { d: d, m: '', p: p, f: f, ext: ext };
}

// ---------------------------------------------------------------------------
// 2. 扣代码版
// ---------------------------------------------------------------------------
const mine = require('../get_data.js');

// ---------------------------------------------------------------------------
// 3. 同种子工具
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
  var r = withSeed(seed, refFn);
  var m = withSeed(seed, mineFn);
  check(label + ' seed=' + seed, r, m);
}

console.log('== 原始模块加载成功 ==');
console.log('module 3 keys :', Object.keys(refM3).join(','));
console.log('module 10     :', Object.keys(refM10).join(','));
console.log('module 56 type:', typeof refM56);
console.log('');

// ---------------------------------------------------------------------------
// 5. 用例
// ---------------------------------------------------------------------------
var TOKEN = '9fd36eb7cd3d47f0b9886f35e26b5ff7';
var rnd = makeRand(999);

function randStr(n) {
  var chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_,.:-';
  var s = '';
  for (var i = 0; i < n; i++) s += chars[Math.floor(rnd() * chars.length)];
  return s;
}

// 5.1 xorEncode：数字串 / 中文 / 空 / 长文本
var texts = ['', '0', '156', '0,0,123', '1,120,1', '中文测试', 'x,y,t,flag', randStr(200)];
for (var i = 0; i < 200; i++) {
  var t = texts[i % texts.length] + (i >= texts.length ? randStr(i % 40) : '');
  check('xorEncode #' + i, refXorEncode(TOKEN, t), mine.xorEncode(TOKEN, t));
}

// 5.2 xorDecode roundtrip
for (var d = 0; d < 100; d++) {
  var txt = randStr(d % 80) + ',' + d;
  var enc = refXorEncode(TOKEN, txt);
  check('xorDecode #' + d, refXorDecode(TOKEN, enc), mine.xorDecode(TOKEN, enc));
}

// 5.3 sample
for (var s = 0; s < 100; s++) {
  var arr = [];
  var len = s % 120;
  for (var j = 0; j < len; j++) arr.push('p' + j);
  var num = [50, 30, 100, 1, 2][s % 5];
  check('sample len=' + len + ' num=' + num, refSample(arr, num), mine.sample(arr, num));
}

// 5.4 unique2DArray
for (var u = 0; u < 50; u++) {
  var pts = [];
  var n = u % 40;
  for (var k = 0; k < n; k++) pts.push([k, k * 2, k % 7, 1]);
  check('unique2DArray #' + u, refUnique(pts, 2), mine.unique2DArray(pts, 2));
}

// 5.5 extractTraceFeatures：各种长度，含重复时间戳 / 负数 / 浮点
function makePoints(count, seed) {
  var r = makeRand(seed);
  var pts = [];
  var x = 0;
  var y = 0;
  var t = 0;
  for (var i = 0; i < count; i++) {
    x += Math.floor(r() * 8) - 2;
    y += Math.floor(r() * 5) - 2;
    // 10% 概率时间戳重复（测 unique2DArray 语义与除零场景）
    t += r() < 0.1 ? 0 : Math.floor(r() * 30) + 1;
    pts.push([x, y, t, 1]);
  }
  return pts;
}

for (var e = 0; e < 80; e++) {
  var count = [0, 1, 2, 3, 4, 5, 10, 30, 80, 200][e % 10];
  var points = makePoints(count, 4000 + e);
  var refF;
  var mineF;
  try {
    refF = refExtract(refUnique(points, 2));
  } catch (err) {
    refF = 'THROW:' + err.message;
  }
  try {
    mineF = mine.extractTraceFeatures(mine.unique2DArray(points, 2));
  } catch (err2) {
    mineF = 'THROW:' + err2.message;
  }
  check('extractTraceFeatures count=' + count + ' #' + e, refF, mineF);
}

// 5.6 buildCheckData 整体（同种子，p→d→f→ext 顺序）
for (var b = 0; b < 200; b++) {
  var cnt = 3 + (b % 120);
  var trace = makePoints(cnt, 8000 + b);
  var left = 40 + (b % 240);
  var width = 320;
  var mdc = 1 + (b % 3);
  checkWithSeed(
    'buildCheckData n=' + cnt + ' left=' + left + ' #' + b,
    50000 + b,
    function () {
      return refBuildCheckData({
        token: TOKEN,
        atomTraceData: trace,
        left: left,
        width: width,
        mouseDownCounts: mdc
      });
    },
    function () {
      return mine.buildCheckData({
        token: TOKEN,
        atomTraceData: trace,
        left: left,
        width: width,
        mouseDownCounts: mdc
      });
    }
  );
}

// ---------------------------------------------------------------------------
// 6. 结果
// ---------------------------------------------------------------------------
console.log('通过: ' + pass + '  失败: ' + fail);
if (fail > 0) {
  console.log('\n失败详情（前 10 条）：');
  failures.slice(0, 10).forEach(function (f) {
    console.log('\n[' + f.label + ']');
    console.log('  ref : ' + String(f.ref).slice(0, 260));
    console.log('  mine: ' + String(f.mine).slice(0, 260));
  });
  process.exitCode = 1;
} else {
  console.log('\n全部一致：get_data.js 与 3_core-optimi.js 原始模块（module 3/10/56）语义等价。');
  var demo = mine.buildCheckData({
    token: TOKEN,
    atomTraceData: makePoints(30, 12345),
    left: 120,
    width: 320,
    mouseDownCounts: 1
  });
  console.log('样例 data:', JSON.stringify(demo).slice(0, 200) + '...');
}
