/**
 * step3_rename.js
 * 目标: 作用域感知的确定性重命名，消除 _0x 标识符噪音。
 *
 * 原则:
 *  - 只重命名真实 binding (变量/参数/函数声明)，**不碰对象属性名**(可能被字符串索引)
 *  - 按 scope 局部计数，配合已用名集合防冲突，名字短且全局无歧义
 *  - 前缀携带类型信息: fn*=函数, p*=参数, obj*=对象字面量, arr*=数组字面量, v*=其他变量
 *  - 输出 rename_map.json 供回查原始文件
 *
 * 安全前提: 目标代码不使用 eval / with，重命名不会改变语义。
 * 用法: node scripts/step3_rename.js <in.js> <out.js> [intermediateDir]
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generate = require('@babel/generator').default;
const t = require('@babel/types');

const input = process.argv[2] || 'intermediate/origin_step2_normalized.js';
const output = process.argv[3] || 'intermediate/origin_step3_renamed.js';
const interDir = process.argv[4] || 'intermediate';
const name = 'origin';

const code = fs.readFileSync(input, 'utf8');
console.log(`[step3] input = ${input} (${code.length} chars)`);

const ast = parser.parse(code, {
  sourceType: 'unambiguous',
  errorRecovery: true,
  allowReturnOutsideFunction: true,
});
if (ast.errors && ast.errors.length) {
  console.error(`[step3] ✗ 解析诊断 ${ast.errors.length} 条，停止:`);
  ast.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
  process.exit(2);
}
console.log('[step3] ✓ 解析无诊断');

// ---- 前置安全检查: eval / with 存在时禁用重命名 ----
// 白名单: eval('(' + X + ')') 是 json2.js 的 JSON.parse polyfill 兜底分支，
//         执行的是外部 JSON 文本，不引用本地作用域变量 -> 重命名安全。
//         window.eval(...) 在全局作用域执行，同样无法访问本文件局部变量。
function isJsonPolyfillEval(arg) {
  // '(' + X + ')' 左结合解析为 (('(' + X) + ')')
  if (!t.isBinaryExpression(arg) || arg.operator !== '+') return false;
  if (!t.isStringLiteral(arg.right, { value: ')' })) return false;
  const l = arg.left;
  return t.isBinaryExpression(l) && l.operator === '+' && t.isStringLiteral(l.left, { value: '(' });
}

const evalSites = [];
let blockingEval = 0;
let hasWith = false;
traverse(ast, {
  CallExpression(p) {
    const c = p.node.callee;
    let how = null;
    if (t.isIdentifier(c) && c.name === 'eval') how = 'direct';
    else if (t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.property) && c.property.name === 'eval') how = 'member';
    if (!how) return;
    const arg = p.node.arguments[0];
    const whitelisted = how === 'member' || isJsonPolyfillEval(arg);
    evalSites.push({
      how,
      line: p.node.loc ? p.node.loc.start.line : null,
      whitelisted,
      argPreview: arg ? generate(arg).code.slice(0, 70) : '<no-arg>',
    });
    if (!whitelisted) blockingEval++;
  },
  WithStatement() {
    hasWith = true;
  },
});
console.log(`[step3] eval 站点 ${evalSites.length} 处:`);
evalSites.forEach((s) =>
  console.log(`    line ${s.line} [${s.how}] ${s.whitelisted ? '白名单' : '⚠ 未白名单'} arg=${s.argPreview}`)
);
if (hasWith || blockingEval) {
  console.error(`[step3] ✗ 存在 with=${hasWith} / 未白名单 eval=${blockingEval}，重命名不安全，停止`);
  process.exit(2);
}
console.log('[step3] ✓ 无 with，eval 站点全部白名单(JSON polyfill / window.eval)，重命名安全');

const TARGET_RE = /^_0x[0-9a-f]+$/;
const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import',
  'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'await',
  'arguments', 'eval', 'undefined', 'NaN', 'Infinity', 'window', 'document', 'globalThis',
]);

function classify(binding) {
  const p = binding.path;
  if (binding.kind === 'param') return 'p';
  if (p.isFunctionDeclaration()) return 'fn';
  if (p.isClassDeclaration()) return 'cls';
  if (p.isVariableDeclarator()) {
    const init = p.node.init;
    if (t.isFunctionExpression(init) || t.isArrowFunctionExpression(init)) return 'fn';
    if (t.isObjectExpression(init)) return 'obj';
    if (t.isArrayExpression(init)) return 'arr';
    return 'v';
  }
  return 'v';
}

const renameMap = [];
let renamedCount = 0;

// ---- 收集全部作用域 ----
// 关键: 新名字必须**全局唯一**。否则父作用域 v0 与子作用域 v0 会形成 shadow，
// 使子作用域内原本指向父级变量的引用被错误覆盖，静默改变语义。
const allScopes = new Set();
traverse(ast, {
  Scopable(p) {
    allScopes.add(p.scope);
  },
});

// 全局已用名集合: 预先收录所有**不打算改名**的 binding 名(业务保留名)
const globalUsed = new Set();
for (const s of allScopes) {
  for (const n of Object.keys(s.bindings)) {
    if (!TARGET_RE.test(n)) globalUsed.add(n);
  }
}

const counters = {};
// 按节点位置排序，父作用域天然在子作用域之前 -> 处理顺序确定
const scopeList = [...allScopes].sort((a, b) => (a.path.node.start || 0) - (b.path.node.start || 0));

for (const scope of scopeList) {
  const targets = Object.keys(scope.bindings)
    .filter((n) => TARGET_RE.test(n))
    .map((n) => ({ bname: n, binding: scope.bindings[n] }))
    .sort((a, b) => (a.binding.identifier.start || 0) - (b.binding.identifier.start || 0));

  for (const { bname, binding } of targets) {
    const prefix = classify(binding);
    let newName;
    let guard = 0;
    do {
      counters[prefix] = (counters[prefix] || 0) + 1;
      newName = prefix + counters[prefix];
      if (++guard > 100000) throw new Error('rename loop runaway');
    } while (globalUsed.has(newName) || RESERVED.has(newName));

    globalUsed.add(newName);

    const line = binding.identifier.loc ? binding.identifier.loc.start.line : null;
    try {
      scope.rename(bname, newName);
      renamedCount++;
      renameMap.push({ old: bname, new: newName, kind: prefix, line });
    } catch (e) {
      console.error(`[step3] ⚠ 重命名失败 ${bname} -> ${newName}: ${e.message}`);
    }
  }
}
console.log(`[step3] 重命名 binding 数 = ${renamedCount} (作用域 ${scopeList.length} 个)`);

// ---- 残留统计: 未被重命名的 _0x 标识符(多为对象属性名) ----
const residual = {};
let residualTotal = 0;
traverse(ast, {
  Identifier(p) {
    if (!TARGET_RE.test(p.node.name)) return;
    // 属性名位置不计(有意保留)
    if (p.parentPath.isMemberExpression() && p.parentPath.node.property === p.node && !p.parentPath.node.computed) return;
    if (p.parentPath.isObjectProperty() && p.parentPath.node.key === p.node && !p.parentPath.node.computed) {
      residualTotal++;
      residual[p.node.name] = (residual[p.node.name] || 0) + 1;
      return;
    }
    residualTotal++;
    residual[p.node.name] = (residual[p.node.name] || 0) + 1;
  },
});
console.log(`[step3] 残留 _0x 标识符引用 = ${residualTotal} (种类 ${Object.keys(residual).length})`);
console.log(`[step3] 残留 Top: ${Object.entries(residual).sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0] + '×' + x[1]).join(', ')}`);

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
  console.error(`[step3] ✗ 输出重解析出现 ${recheck.errors.length} 条诊断，不写出:`);
  recheck.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
  process.exit(2);
}
console.log('[step3] ✓ 输出重解析无诊断');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, out.code, 'utf8');
console.log(`[step3] 输出 = ${output} (${out.code.length} chars)`);

fs.mkdirSync(interDir, { recursive: true });
fs.writeFileSync(path.join(interDir, `${name}_rename_map.json`), JSON.stringify(renameMap, null, 2), 'utf8');
fs.writeFileSync(
  path.join(interDir, `${name}_step3_report.json`),
  JSON.stringify({ input, output, renamedCount, residualTotal, residualTop: Object.entries(residual).sort((a, b) => b[1] - a[1]).slice(0, 40), outSizeChars: out.code.length }, null, 2),
  'utf8'
);
console.log(`[step3] 映射表 = ${path.join(interDir, name + '_rename_map.json')}`);
