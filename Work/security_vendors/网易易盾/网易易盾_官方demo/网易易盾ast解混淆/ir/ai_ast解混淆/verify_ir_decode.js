/**
 * verify_ir_decode.js —— 解码器差分验证
 *
 * 做两件事：
 *   1) 从原始 ir.2.0.13.js 中只抽取 `var a = [...]` 与 `function y(n,t){...}`，
 *      放进 vm 沙箱执行（不加载任何业务代码/网络/文件能力），得到"真值"
 *   2) 与 ir_decoder_lib.js 的纯 JS 复刻逐下标比对全部 1059 项
 *
 * 同时静态复核最终产物：无残留 y( 调用、无解码器/数组、可重新 parse。
 *
 * 用法：node verify_ir_decode.js [原始文件] [还原产物]
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const generate = require('@babel/generator').default;
const t = require('@babel/types');
const { parse, extractDecoder, decodeString } = require('./ir_decoder_lib');

const ORIG = path.resolve(process.argv[2] || 'ir.2.0.13.js');
const OUT = path.resolve(process.argv[3] || 'ir_deobf.js');

const ast = parse(fs.readFileSync(ORIG, 'utf8'));
const info = extractDecoder(ast);

// ---- 1. 抽取解码器与数组，在隔离 vm 中执行 ----
const decoderCode = generate(info.decoderPath.node).code;
const arrayCode = generate(t.variableDeclaration('var', [info.arrayPath.node])).code;
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(`${arrayCode}\n${decoderCode}`, sandbox, { timeout: 5000 });
const refY = sandbox.y;
if (typeof refY !== 'function') throw new Error('vm 中未取得解码函数 y');

// ---- 2. 全量差分 ----
let pass = 0, fail = 0, failSamples = [];
for (let i = 0; i < info.arrayElements.length; i++) {
  let expect, actual;
  try { expect = refY(i); } catch (e) { expect = '__THROW__' + e.message; }
  actual = decodeString(info.arrayElements[i].value, info.alphabet);
  if (expect === actual) pass++;
  else {
    fail++;
    if (failSamples.length < 5) failSamples.push({ i, expect, actual });
  }
}
console.log(`[差分] 原始解码器(vm) vs 纯JS复刻: ${pass}/${pass + fail} 一致, 失败 ${fail}`);
failSamples.forEach(s => console.log('  失败样本:', s));

// ---- 3. 产物静态复核 ----
const outCode = fs.readFileSync(OUT, 'utf8');
const outAst = parse(outCode); // 解析失败会抛错
let residualY = 0, residualDecoder = 0;
const traverse = require('@babel/traverse').default;
traverse(outAst, {
  CallExpression(p) {
    if (t.isIdentifier(p.node.callee) && p.node.callee.name === 'y') residualY++;
  },
});
if (/VxdsAA|lLwBXA|hnrjbR|nozufdvtxsrgawjkelqcpyihbm/.test(outCode)) residualDecoder++;
console.log(`[产物] parse 通过; 残留 y() 调用 ${residualY}; 残留解码器特征 ${residualDecoder}`);
console.log(`[产物] 行数 ${outCode.split('\n').length}; 字符数 ${outCode.length}`);

const ok = fail === 0 && residualY === 0 && residualDecoder === 0;
console.log(ok ? '\n✅ 验证通过' : '\n❌ 验证失败');
process.exit(ok ? 0 : 1);
