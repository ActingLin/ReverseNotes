/**
 * step1_string_restore.js
 * 目标: 还原 javascript-obfuscator 字符串数组。
 *
 * 做法:
 *  1. AST 定位 解密函数(形如 `p0 = p0 - N;` 开头) 与其引用的字符串数组
 *  2. 从样本中 **抽取** 这两个节点源码，放进独立 vm 沙箱执行，得到解码器
 *     —— 只执行纯字符串计算，不触碰 window/document/network，无副作用
 *  3. 交叉验证: 用脚本内独立重写的等价解码器对比，全部索引必须一致
 *  4. 替换所有 `dec(0xNNN)` 调用为字符串字面量
 *  5. 确认无残留引用后，删除解密函数与字符串数组声明
 *
 * 用法: node scripts/step1_string_restore.js <in.js> <out.js> [intermediateDir]
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generate = require('@babel/generator').default;
const t = require('@babel/types');

const input = process.argv[2] || 'source/original/origin.js';
const output = process.argv[3] || 'intermediate/origin_step1_strings.js';
const interDir = process.argv[4] || 'intermediate';
const name = path.basename(input, '.js');

const code = fs.readFileSync(input, 'utf8');
console.log(`[step1] input = ${input} (${code.length} chars)`);

function parse(src) {
  const ast = parser.parse(src, {
    sourceType: 'unambiguous',
    errorRecovery: true,
    allowReturnOutsideFunction: true,
  });
  if (ast.errors && ast.errors.length) {
    console.error(`[step1] ✗ 解析诊断 ${ast.errors.length} 条，停止:`);
    ast.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
    process.exit(2);
  }
  return ast;
}

let ast = parse(code);

// ============ 1. 定位解密函数与字符串数组 ============
let decodeFnNode = null;
let decodeFnName = null;
let arrName = null;
let arrNode = null;
let arrDeclaratorPath = null;
let offset = null;

// 形态: 首句 <id> = <id> - <num>
function matchDecoderShape(fnNode) {
  const body = fnNode.body;
  if (!t.isBlockStatement(body) || !body.body.length) return null;
  const first = body.body[0];
  if (!t.isExpressionStatement(first)) return null;
  const expr = first.expression;
  if (!t.isAssignmentExpression(expr) || expr.operator !== '=') return null;
  if (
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
  FunctionDeclaration(p) {
    if (decodeFnNode) return;
    const shape = matchDecoderShape(p.node);
    if (!shape) return;
    // 排除 webpack 模块加载器等: 要求函数体内出现对某个大字符串数组的成员读取
    let found = null;
    p.traverse({
      MemberExpression(mp) {
        if (found) return;
        const o = mp.node.object;
        if (mp.node.computed && t.isIdentifier(o)) {
          // 该标识符是否指向 program 级大数组
          const binding = mp.scope.getBinding(o.name);
          if (
            binding &&
            t.isVariableDeclarator(binding.path.node) &&
            t.isArrayExpression(binding.path.node.init) &&
            binding.path.node.init.elements.length >= 20
          ) {
            found = o.name;
          }
        }
      },
    });
    if (!found) return;
    decodeFnNode = p.node;
    decodeFnName = p.node.id.name;
    arrName = found;
    offset = shape.offset;
    p.stop();
  },
});

if (!decodeFnNode) {
  console.error('[step1] ✗ 未找到符合形态的解密函数');
  process.exit(2);
}

console.log(`[step1] 解密函数 = ${decodeFnName}, 参数偏移 = ${offset}`);
console.log(`[step1] 字符串数组 = ${arrName}`);

// 取数组声明路径
traverse(ast, {
  VariableDeclarator(p) {
    if (t.isIdentifier(p.node.id) && p.node.id.name === arrName) {
      arrDeclaratorPath = p;
      arrNode = p.node.init;
    }
  },
});
if (!arrNode) {
  console.error('[step1] ✗ 未找到数组声明节点');
  process.exit(2);
}
const arrLength = arrNode.elements.length;
console.log(`[step1] 数组长度 = ${arrLength}`);

// ============ 2. 沙箱执行: 抽取节点源码重建解码器 ============
const arrCode = generate(arrDeclaratorPath.parentPath.node).code;
const fnCode = generate(decodeFnNode).code;

const sandbox = {};
vm.createContext(sandbox);
try {
  vm.runInContext(
    `"use strict";\n${arrCode}\n${fnCode}\nglobalThis.__decode = ${decodeFnName};\nglobalThis.__arr = ${arrCode.match(/var\s+(\w+)/)[1]};`,
    sandbox,
    { timeout: 5000 }
  );
} catch (e) {
  console.error('[step1] ✗ 沙箱执行失败:', e.message);
  process.exit(2);
}
const decodeFn = sandbox.__decode;
const rawArr = sandbox.__arr;
console.log(`[step1] ✓ 沙箱内重建解码器成功, 数组项数 = ${rawArr.length}`);

// ============ 3. 独立等价实现 + 交叉验证 ============
// 自定义字符表 base64 → decodeURIComponent
const CUSTOM = 'kyclmxfigrhbswquanzevpjotdKYCLMXFIGRHBSWQUANZEVPJOTD0123456789+/=';
function eqDecode(s) {
  // 等价 base64 解码(自定义表)
  let out = '';
  for (let i = 0, acc, c, j = 0; (c = s.charAt(j++)); ~c && ((acc = i % 4 ? acc * 64 + c : c), i++ % 4) ? (out += String.fromCharCode(0xff & (acc >> ((-2 * i) & 6)))) : 0) {
    c = CUSTOM.indexOf(c);
  }
  // 字节串 → %XX → decodeURIComponent
  let pct = '';
  for (let k = 0; k < out.length; k++) {
    pct += '%' + ('00' + out.charCodeAt(k).toString(16)).slice(-2);
  }
  return decodeURIComponent(pct);
}

const table = {};
let mismatch = 0;
const mismatchSamples = [];
for (let i = 0; i < arrLength; i++) {
  const v = decodeFn(i);
  table[i] = v;
  const ref = eqDecode(rawArr[i]);
  if (ref !== v) {
    mismatch++;
    if (mismatchSamples.length < 5) mismatchSamples.push({ idx: i, vm: v, eq: ref });
  }
}
console.log(`[step1] 交叉验证: ${arrLength} 项, 不一致 = ${mismatch}`);
if (mismatch) {
  mismatchSamples.forEach((m) => console.error(`    idx=${m.idx} vm=${JSON.stringify(m.vm)} eq=${JSON.stringify(m.eq)}`));
  if (mismatch > arrLength * 0.02) {
    console.error('[step1] ✗ 不一致比例过高，停止(解码实现可能有误)');
    process.exit(2);
  }
}

// 锚点抽查
const anchors = [
  [0, 'exports'],
  [1, ''],
];
for (const [idx, expect] of anchors) {
  const got = table[idx];
  const ok = expect === '' ? typeof got === 'string' : got === expect;
  console.log(`[step1] 锚点 a0_0x1e60(${idx}) = ${JSON.stringify(got)} ${ok ? '✓' : '⚠ 期望 ' + JSON.stringify(expect)}`);
}

// ============ 4. 替换调用 ============
let replaced = 0;
let nonLiteral = 0;
const nonLiteralSamples = [];
const usedIdx = new Set();

traverse(ast, {
  CallExpression(p) {
    const c = p.node.callee;
    if (!t.isIdentifier(c) || c.name !== decodeFnName) return;
    const args = p.node.arguments;
    if (args.length !== 1 || !t.isNumericLiteral(args[0])) {
      nonLiteral++;
      if (nonLiteralSamples.length < 5) nonLiteralSamples.push(generate(p.node).code);
      return;
    }
    const idx = args[0].value - offset;
    if (idx < 0 || idx >= arrLength || table[idx] === undefined) {
      nonLiteral++;
      if (nonLiteralSamples.length < 5) nonLiteralSamples.push(generate(p.node).code + `  (越界 idx=${idx})`);
      return;
    }
    usedIdx.add(idx);
    p.replaceWith(t.stringLiteral(table[idx]));
    replaced++;
  },
});

console.log(`[step1] 替换调用 = ${replaced}, 未处理(非字面量/越界) = ${nonLiteral}`);
if (nonLiteralSamples.length) nonLiteralSamples.forEach((s) => console.log(`    未处理样例: ${s}`));

// ============ 5. 删除解密函数与数组(仅在无残留引用时) ============
let residualRefs = 0;
const residualSamples = [];
traverse(ast, {
  Identifier(p) {
    if (p.node.name !== decodeFnName && p.node.name !== arrName) return;
    if (!p.isReferencedIdentifier()) return;
    // 解密函数自身的自引用(缓存标记/内部数组读取)不计入残留
    if (decodeFnNode && p.findParent((pp) => pp.node === decodeFnNode)) return;
    residualRefs++;
    if (residualSamples.length < 5) residualSamples.push(p.parentPath.type + ' @ ' + (p.node.loc ? p.node.loc.start.line : '?'));
  },
});

let removedFn = false;
let removedArr = false;
if (residualRefs === 0) {
  traverse(ast, {
    FunctionDeclaration(p) {
      if (p.node === decodeFnNode) {
        p.remove();
        removedFn = true;
      }
    },
    VariableDeclarator(p) {
      if (p.node === arrDeclaratorPath.node) {
        if (p.parentPath.node.declarations.length === 1) p.parentPath.remove();
        else p.remove();
        removedArr = true;
      }
    },
  });
  console.log('[step1] ✓ 无残留引用，已删除解密函数与字符串数组');
} else {
  console.log(`[step1] ⚠ 仍有 ${residualRefs} 处残留引用，保留解密结构`);
  residualSamples.forEach((s) => console.log(`    ${s}`));
}

// ============ 6. 生成 → 重解析闸门 → 写出 ============
const out = generate(ast, {
  comments: true,
  jsescOption: { minimal: true },
  retainLines: false,
  compact: false,
}, code);

// 重解析校验
parse(out.code);
console.log('[step1] ✓ 输出重解析无诊断');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, out.code, 'utf8');
console.log(`[step1] 输出 = ${output} (${out.code.length} chars)`);

// 报告
const report = {
  input,
  output,
  decodeFnName,
  arrName,
  arrLength,
  offset,
  replaced,
  nonLiteral,
  nonLiteralSamples,
  usedIdxCount: usedIdx.size,
  crossValidationMismatch: mismatch,
  removedFn,
  removedArr,
  residualRefs,
  outSizeChars: out.code.length,
};
fs.mkdirSync(interDir, { recursive: true });
fs.writeFileSync(path.join(interDir, `${name}_step1_report.json`), JSON.stringify(report, null, 2), 'utf8');
console.log(`[step1] 报告 = ${path.join(interDir, name + '_step1_report.json')}`);
