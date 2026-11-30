/**
 * step2_normalize.js
 * 目标: 低风险可读性规范化(不改变任何运行语义)。
 *
 * pass:
 *  A. 数值字面量还原为十进制  (0x1 -> 1, 清 extra.raw)
 *  B. 字符串字面量统一单引号并还原转义 (\x20 -> 空格, 清 extra.raw + quotes:'single')
 *  C. 字符串成员访问 dot 化  obj['key'] -> obj.key
 *     - key 必须是合法标识符
 *     - object 为 NumericLiteral 时跳过 (1.toString 是语法错误)
 *
 * 用法: node scripts/step2_normalize.js <in.js> <out.js> [intermediateDir]
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generate = require('@babel/generator').default;
const t = require('@babel/types');

const input = process.argv[2] || 'intermediate/origin_step1_strings.js';
const output = process.argv[3] || 'intermediate/origin_step2_normalized.js';
const interDir = process.argv[4] || 'intermediate';
const name = path.basename(input, '.js').replace(/_step\d+.*$/, '');

const code = fs.readFileSync(input, 'utf8');
console.log(`[step2] input = ${input} (${code.length} chars)`);

const ast = parser.parse(code, {
  sourceType: 'unambiguous',
  errorRecovery: true,
  allowReturnOutsideFunction: true,
});
if (ast.errors && ast.errors.length) {
  console.error(`[step2] ✗ 解析诊断 ${ast.errors.length} 条，停止:`);
  ast.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
  process.exit(2);
}
console.log('[step2] ✓ 解析无诊断');

const stats = { numLiterals: 0, strLiterals: 0, dotAccess: 0, skippedDot: 0 };
const skippedSamples = [];

// ---- A/B: 清理字面量 raw ----
traverse(ast, {
  NumericLiteral(p) {
    if (p.node.extra) {
      delete p.node.extra.raw;
      delete p.node.extra.rawValue;
      stats.numLiterals++;
    }
  },
  StringLiteral(p) {
    if (p.node.extra) {
      delete p.node.extra.raw;
      delete p.node.extra.rawValue;
      stats.strLiterals++;
    }
  },
});

// ---- C: 成员访问 dot 化 ----
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
// ES 保留字作为属性名在现代引擎合法，但为避免生成器/旧环境歧义，保守跳过
const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import',
  'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'await',
]);

traverse(ast, {
  MemberExpression(p) {
    if (!p.node.computed) return;
    const prop = p.node.property;
    if (!t.isStringLiteral(prop)) return;
    const key = prop.value;
    if (!IDENT_RE.test(key) || RESERVED.has(key)) {
      stats.skippedDot++;
      return;
    }
    // object 为数字字面量时不可 dot 化: 1.toString 语法错误
    const obj = p.node.object;
    if (t.isNumericLiteral(obj)) {
      stats.skippedDot++;
      if (skippedSamples.length < 5) skippedSamples.push(generate(p.node).code + '  (数字字面量作 object)');
      return;
    }
    p.node.computed = false;
    p.node.property = t.identifier(key);
    stats.dotAccess++;
  },
});

console.log(`[step2] 数值字面量规范化 = ${stats.numLiterals}`);
console.log(`[step2] 字符串字面量规范化 = ${stats.strLiterals}`);
console.log(`[step2] dot 化成员访问 = ${stats.dotAccess}, 跳过 = ${stats.skippedDot}`);
skippedSamples.forEach((s) => console.log(`    跳过样例: ${s}`));

// ---- 生成 → 重解析闸门 ----
const out = generate(ast, {
  comments: true,
  jsescOption: { minimal: true, quotes: 'single' },
  retainLines: false,
  compact: false,
});

const recheck = parser.parse(out.code, {
  sourceType: 'unambiguous',
  errorRecovery: true,
  allowReturnOutsideFunction: true,
});
if (recheck.errors && recheck.errors.length) {
  console.error(`[step2] ✗ 输出重解析出现 ${recheck.errors.length} 条诊断，不写出:`);
  recheck.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
  process.exit(2);
}
console.log('[step2] ✓ 输出重解析无诊断');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, out.code, 'utf8');
console.log(`[step2] 输出 = ${output} (${out.code.length} chars)`);

fs.mkdirSync(interDir, { recursive: true });
fs.writeFileSync(
  path.join(interDir, `${name}_step2_report.json`),
  JSON.stringify({ input, output, ...stats, skippedSamples, outSizeChars: out.code.length }, null, 2),
  'utf8'
);
