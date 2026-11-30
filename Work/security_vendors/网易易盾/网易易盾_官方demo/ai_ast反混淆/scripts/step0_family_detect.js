/**
 * step0_family_detect.js
 * 目标: 对 origin.js 做 AST 家族识别，不做任何改写。
 * 输出: intermediate/<name>_step0_report.json
 *
 * 判定维度:
 *  1. 字符串数组: VariableDeclarator.init 为 ArrayExpression 且长度 >= 20，元素以 StringLiteral 为主
 *  2. 解密函数: FunctionDeclaration/FunctionExpression, 首个语句形如 `p0 = p0 - <number>`
 *  3. 调用统计: 解密函数标识符被调用的次数
 *  4. 防护痕迹: debugger / setInterval / self-defending 缓存标记 / 数组旋转 IIFE
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');

const input = process.argv[2] || '../source/original/origin.js';
const outDir = process.argv[3] || 'intermediate';
const name = path.basename(input, '.js');

const code = fs.readFileSync(input, 'utf8');

console.log(`[step0] input = ${input} (${code.length} chars)`);

const ast = parser.parse(code, {
  sourceType: 'unambiguous',
  errorRecovery: true,
  allowReturnOutsideFunction: true,
  plugins: [],
});

// ---- 闸门: 解析诊断 ----
if (ast.errors && ast.errors.length) {
  console.error(`[step0] ✗ Babel 收集到 ${ast.errors.length} 条解析诊断，按 skill 闸门要求停止:`);
  ast.errors.slice(0, 10).forEach((e, i) => {
    console.error(`  ${i + 1}. ${e.message} @ ${e.loc ? e.loc.line + ':' + e.loc.column : '?'}`);
  });
  process.exit(2);
}
console.log('[step0] ✓ 解析无诊断');

// ---- 1. 字符串数组 ----
const stringArrays = [];
// ---- 2. 解密函数 ----
const decoders = [];

/** 判断函数体是否符合 obfuscator 解密函数形态: 首句 p0 = p0 - <num> */
function matchDecoderShape(fnPath) {
  const body = fnPath.node.body;
  if (!t.isBlockStatement(body) || !body.body.length) return null;
  const first = body.body[0];
  if (!t.isExpressionStatement(first)) return null;
  const expr = first.expression;
  if (!t.isAssignmentExpression(expr) || expr.operator !== '-=' && expr.operator !== '=') return null;

  // 形态 A: p0 = p0 - <num>
  if (
    t.isAssignmentExpression(expr) &&
    t.isIdentifier(expr.left) &&
    t.isBinaryExpression(expr.right) &&
    expr.right.operator === '-' &&
    t.isIdentifier(expr.right.left) &&
    expr.right.left.name === expr.left.name &&
    t.isNumericLiteral(expr.right.right)
  ) {
    return { param: expr.left.name, offset: expr.right.right.value };
  }
  return null;
}

traverse(ast, {
  VariableDeclarator(p) {
    const init = p.node.init;
    if (!t.isArrayExpression(init)) return;
    if (init.elements.length < 20) return;
    const strs = init.elements.filter((e) => t.isStringLiteral(e));
    const ratio = strs.length / init.elements.length;
    if (ratio < 0.8) return;
    stringArrays.push({
      name: t.isIdentifier(p.node.id) ? p.node.id.name : '<pattern>',
      length: init.elements.length,
      stringRatio: +ratio.toFixed(3),
      line: p.node.loc ? p.node.loc.start.line : null,
      scope: p.scope.parent === p.scope.getProgramParent() ? 'program' : 'inner',
    });
  },

  FunctionDeclaration(p) {
    const shape = matchDecoderShape(p);
    if (!shape) return;
    if (!p.node.id) return;
    decoders.push({
      name: p.node.id.name,
      params: p.node.params.map((x) => (t.isIdentifier(x) ? x.name : '<p>')),
      decodeParam: shape.param,
      offset: shape.offset,
      line: p.node.loc ? p.node.loc.start.line : null,
      kind: 'declaration',
    });
  },

  FunctionExpression(p) {
    const shape = matchDecoderShape(p);
    if (!shape) return;
    decoders.push({
      name: t.isIdentifier(p.node.id) ? p.node.id.name : '<anonymous>',
      parentKind: p.parentPath.node.type,
      decodeParam: shape.param,
      offset: shape.offset,
      line: p.node.loc ? p.node.loc.start.line : null,
      kind: 'expression',
    });
  },
});

// ---- 3. 调用统计 + 防护痕迹 ----
const callCount = {};
const guard = { debugger: 0, setInterval: 0, selfDefendingCacheHits: [], whileTrueIife: 0, consoleBlocked: 0 };
const memberKeyCount = {}; // p['key'] 形态统计

traverse(ast, {
  CallExpression(p) {
    const callee = p.node.callee;
    if (t.isIdentifier(callee)) {
      callCount[callee.name] = (callCount[callee.name] || 0) + 1;
    } else if (t.isMemberExpression(callee) && !p.node.callee.computed && t.isIdentifier(callee.property)) {
      const k = `<member>.${callee.property.name}`;
      callCount[k] = (callCount[k] || 0) + 1;
    }
  },
  DebuggerStatement() {
    guard.debugger++;
  },
  Identifier(p) {
    if (p.node.name === 'setInterval' && p.isReferencedIdentifier()) guard.setInterval++;
  },
  WhileStatement(p) {
    const test = p.node.test;
    if (t.isUnaryExpression(test) && test.operator === '!' && t.isArrayExpression(test.argument)) {
      guard.whileTrueIife++;
    }
  },
});

// 自卫: 解密函数上挂的 `X['lInzJz'] === undefined` / `X['UnDJmF']` 形态
traverse(ast, {
  MemberExpression(p) {
    if (p.node.computed || !t.isIdentifier(p.node.property)) return;
    const n = p.node.property.name;
    if (/^[A-Za-z]{6}$/.test(n) && decoders.length) {
      memberKeyCount[n] = (memberKeyCount[n] || 0) + 1;
    }
  },
});

const decoderNames = decoders.map((d) => d.name);
for (const d of decoders) {
  d.callCount = callCount[d.name] || 0;
}

const report = {
  input,
  sizeChars: code.length,
  parseErrors: 0,
  stringArrays: stringArrays.sort((a, b) => b.length - a.length),
  decoders: decoders.sort((a, b) => b.callCount - a.callCount),
  guard,
  topCalls: Object.entries(callCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([k, v]) => ({ callee: k, count: v })),
  suspiciousMemberKeys: Object.entries(memberKeyCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([k, v]) => ({ key: k, count: v })),
};

fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `${name}_step0_report.json`);
fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

// ---- 控制台摘要 ----
console.log('\n================ 家族识别摘要 ================');
console.log(`字符串数组数量: ${stringArrays.length}`);
stringArrays.slice(0, 8).forEach((a) => {
  console.log(`  - ${a.name}: len=${a.length} strRatio=${a.stringRatio} line=${a.line} scope=${a.scope}`);
});
console.log(`\n解密函数数量: ${decoders.length}`);
decoders.slice(0, 12).forEach((d) => {
  console.log(`  - ${d.name}(${d.params.join(', ')}) offset=${d.offset} line=${d.line} calls=${d.callCount}`);
});
console.log(`\n防护痕迹: debugger=${guard.debugger} setInterval=${guard.setInterval} whileTrueIife=${guard.whileTrueIife}`);
console.log(`\nTop 调用: ${report.topCalls.slice(0, 10).map((x) => x.callee + '=' + x.count).join(', ')}`);
console.log(`\n报告已写出: ${outPath}`);
