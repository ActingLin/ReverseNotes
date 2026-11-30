/**
 * deobf_ir.js —— 还原 ir.2.0.13.js（网易易盾 ir 模块，obfuscator.io 风格字符串数组混淆）
 *
 * 混淆家族判定（两类独立证据）：
 *   A. 全局字符串数组：var a = [1059 个自定义 base64 串]
 *   B. 全局解码器 function y(n) + 2663 处 y(数字) 调用
 *   C. 无字符串数组轮转/自卫函数/控制流平坦化/反调试（已用 binding.constant 与结构扫描确认）
 *
 * 流水线（每轮 generate -> 重新 parse 校验）：
 *   step1 字符串恢复：y(数字) -> 字符串字面量；y(条件表达式) -> 条件表达式 + 分支内联
 *   step2 结构清理：删除解码器 function y 与字符串数组声明；obj["prop"] -> obj.prop
 *   step3 常量折叠：h(x) -> typeof x；typeof 条件折叠；!0/!1 -> 布尔；void 0 -> undefined；字符串拼接
 *
 * 用法：
 *   node deobf_ir.js [输入文件] [输出目录]
 *   默认: ir.2.0.13.js -> ./ (输出 ir_step1_strings.js / ir_step2_norm.js / ir_deobf.js)
 */
const fs = require('fs');
const path = require('path');
const generate = require('@babel/generator').default;
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');
const { parse, extractDecoder, buildDecodedTable } = require('./ir_decoder_lib');

const IN = path.resolve(process.argv[2] || 'ir.2.0.13.js');
const OUTDIR = path.resolve(process.argv[3] || '.');
const STEP1 = path.join(OUTDIR, 'ir_step1_strings.js');
const STEP2 = path.join(OUTDIR, 'ir_step2_norm.js');
const OUT = path.join(OUTDIR, 'ir_deobf.js');

const stats = {};
const log = (...a) => console.log(...a);

function gen(ast) {
  return generate(ast, { comments: true, jsescOption: { minimal: true } }).code;
}

function writeAndRecheck(code, file) {
  fs.writeFileSync(file, code, 'utf8');
  parse(code); // 闸门：产物必须能重新解析
  log(`  -> 写出 ${path.basename(file)} (${code.split('\n').length} 行, ${code.length} 字符)并重解析通过`);
}

const isValidIdentifier = (s) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s);

// ============================================================
// step1: 字符串恢复
// ============================================================
function step1() {
  const src = fs.readFileSync(IN, 'utf8');
  const ast = parse(src);
  const info = extractDecoder(ast);
  const table = buildDecodedTable(info.arrayElements, info.alphabet);
  stats.arraySize = info.arrayElements.length;
  stats.decoderName = info.decoderName;
  stats.alphabet = info.alphabet;
  log(`[step1] 解码器 ${info.decoderName}() / 数组 ${info.arrayName}[${info.arrayElements.length}] / 字符表 ${info.alphabet}`);

  // 递归解析实参：数字 -> 解码串；条件表达式 -> 条件表达式(分支递归)
  function decodeArg(node) {
    if (t.isNumericLiteral(node)) {
      const v = table.get(node.value);
      return v === undefined ? null : t.stringLiteral(v);
    }
    if (t.isConditionalExpression(node)) {
      const cons = decodeArg(node.consequent);
      const alt = decodeArg(node.alternate);
      if (!cons || !alt) return null;
      return t.conditionalExpression(node.test, cons, alt);
    }
    return null;
  }

  let replaced = 0;
  let conditionalRewrites = 0;
  let skipped = 0;

  traverse(ast, {
    CallExpression(p) {
      const callee = p.node.callee;
      if (!t.isIdentifier(callee) || callee.name !== info.decoderName) return;
      if (!p.scope.getBinding(callee.name)) return;
      // 只处理在解码器绑定下的调用（防止同名局部函数误伤）
      if (p.scope.getBinding(callee.name).path.node !== info.decoderPath.node) return;
      if (p.node.arguments.length !== 1) { skipped++; return; }
      const arg = p.node.arguments[0];
      const dec = decodeArg(arg);
      if (!dec) { skipped++; log(`  [警告] 无法静态解析的调用 @${p.node.loc.start.line}: ${p.toString().slice(0, 80)}`); return; }
      if (t.isConditionalExpression(arg)) conditionalRewrites++;
      p.replaceWith(dec);
      replaced++;
    },
  });

  stats.stringCalls = replaced;
  stats.conditionalCalls = conditionalRewrites;
  stats.skippedCalls = skipped;
  log(`[step1] 替换 y() 调用 ${replaced} 处（其中条件实参展开 ${conditionalRewrites} 处），跳过 ${skipped} 处`);
  writeAndRecheck(gen(ast), STEP1);
}

// ============================================================
// step2: 删除解码器 + 字符串数组 + 成员访问规范化
// ============================================================
function step2() {
  const src = fs.readFileSync(STEP1, 'utf8');
  const ast = parse(src);
  const info = extractDecoder(ast); // 此时解码器仍存在，数组仍存在
  const decName = info.decoderName;

  // 用 binding 精确判定：同名但不同作用域的局部变量不会误算
  const isInsideDecoder = (p) => {
    let q = p;
    while (q) {
      if (q.node === info.decoderPath.node) return true;
      q = q.parentPath;
    }
    return false;
  };
  const decoderBinding = info.decoderPath.scope.getBinding(decName);
  const arrayBinding = info.arrayPath.scope.getBinding(info.arrayName);
  if (!decoderBinding || !arrayBinding) throw new Error('无法解析解码器/数组绑定');
  const decRefsOutside = decoderBinding.referencePaths.filter(p => !isInsideDecoder(p)).length;
  const arrRefsOutside = arrayBinding.referencePaths.filter(p => !isInsideDecoder(p)).length;
  log(`[step2] 解码器外部引用 ${decRefsOutside} 处 / 数组外部引用 ${arrRefsOutside} 处`);
  if (decRefsOutside !== 0) throw new Error('解码器仍有外部引用，停止删除');
  if (arrRefsOutside !== 0) throw new Error('字符串数组仍有外部引用，停止删除');

  // 删除解码器函数与数组声明
  let removedDecoder = 0, removedArray = 0;
  traverse(ast, {
    FunctionDeclaration(p) {
      if (p.node === info.decoderPath.node) {
        p.remove();
        removedDecoder = 1;
        p.stop();
      }
    },
  });
  traverse(ast, {
    VariableDeclarator(p) {
      if (p.node === info.arrayPath.node) {
        p.remove();
        removedArray = 1;
        p.stop();
      }
    },
  });
  stats.removedDecoder = removedDecoder;
  stats.removedArray = removedArray;
  log(`[step2] 删除解码器 ${removedDecoder} 个 / 字符串数组声明 ${removedArray} 个`);

  // obj["prop"] -> obj.prop（只处理合法标识符，保留 "@@iterator" 这类非常规键）
  let memberConv = 0;
  traverse(ast, {
    MemberExpression(p) {
      if (!p.node.computed || !t.isStringLiteral(p.node.property)) return;
      const name = p.node.property.value;
      if (!isValidIdentifier(name)) return;
      p.node.computed = false;
      p.node.property = t.identifier(name);
      memberConv++;
    },
  });
  stats.memberConv = memberConv;
  log(`[step2] 计算成员访问 -> 点访问 ${memberConv} 处`);

  writeAndRecheck(gen(ast), STEP2);
}

// ============================================================
// step3: 常量折叠 / typeof 辅助函数内联
// ============================================================
function step3() {
  const src = fs.readFileSync(STEP2, 'utf8');
  const ast = parse(src);
  const codeOf = (node) => generate(node, { compact: true }).code;

  // ---- 3.1 识别 core-js 的 typeof 辅助函数 h（var h = ... ? function(n){return typeof n} : ...）----
  let hBinding = null;
  traverse(ast, {
    VariableDeclarator(p) {
      if (!t.isIdentifier(p.node.id) || p.node.id.name !== 'h') return;
      const init = p.node.init;
      if (!t.isConditionalExpression(init)) return;
      if (!/typeof/.test(codeOf(init))) return;
      const binding = p.scope.getBinding('h');
      if (binding && binding.constant) hBinding = binding;
    },
  });

  let hInlined = 0;
  if (hBinding) {
    // 仅当所有引用都是 h(x) 单参调用时才内联
    const allCalls = hBinding.referencePaths.every(rp =>
      rp.parentPath && rp.parentPath.isCallExpression() && rp.parentPath.node.callee === rp.node && rp.parentPath.node.arguments.length === 1);
    log(`[step3] typeof 辅助函数 h: ${hBinding.referencePaths.length} 处引用, 全部为单参调用=${allCalls}`);
    if (allCalls) {
      for (const rp of hBinding.referencePaths) {
        const callPath = rp.parentPath;
        if (!callPath || !callPath.isCallExpression()) continue;
        callPath.replaceWith(t.unaryExpression('typeof', callPath.node.arguments[0]));
        hInlined++;
      }
    }
  }
  stats.hInlined = hInlined;
  log(`[step3] h(x) -> typeof x 内联 ${hInlined} 处`);

  // 说明：h 被内联后声明本身保留（~8 行），刻意不做跨作用域删绑定，
  // 避免 Babel binding 缓存与手动删除节点不同步导致的误删。

  // ---- 3.2 常量折叠主 pass ----
  const isUndefStr = (n) => t.isStringLiteral(n) && n.value === 'undefined';
  const isTypeof = (n) => t.isUnaryExpression(n, { operator: 'typeof' });
  let condFolds = 0, boolFolds = 0, voidFolds = 0, concatFolds = 0;

  traverse(ast, {
    // "undefined" == typeof X ? "undefined" : typeof X  ->  typeof X
    // "undefined" != typeof X ? typeof X : "undefined"  ->  typeof X
    ConditionalExpression(p) {
      const { test, consequent, alternate } = p.node;
      if (!t.isBinaryExpression(test)) return;
      const { operator, left, right } = test;
      let other = null;
      if (isUndefStr(left)) other = right;
      else if (isUndefStr(right)) other = left;
      if (!other || !isTypeof(other)) return;

      const eq = operator === '==' || operator === '===';
      const neq = operator === '!=' || operator === '!==';
      const matches =
        (eq && isUndefStr(consequent) && codeOf(alternate) === codeOf(other)) ||
        (neq && isUndefStr(alternate) && codeOf(consequent) === codeOf(other));
      if (matches) {
        p.replaceWith(other);
        condFolds++;
      }
    },

    // !0 -> true, !1 -> false
    UnaryExpression(p) {
      const { operator, argument } = p.node;
      if (operator === '!') {
        if (t.isNumericLiteral(argument)) {
          p.replaceWith(t.booleanLiteral(!argument.value));
          boolFolds++;
        } else if (t.isBooleanLiteral(argument)) {
          p.replaceWith(t.booleanLiteral(!argument.value));
          boolFolds++;
        }
      }
      // void 0 -> undefined（仅限无副作用字面量）
      if (operator === 'void') {
        const safe = t.isNumericLiteral(argument) || t.isStringLiteral(argument) ||
                     t.isBooleanLiteral(argument) || t.isNullLiteral(argument);
        if (safe && !p.scope.getBinding('undefined')) {
          p.replaceWith(t.identifier('undefined'));
          voidFolds++;
        }
      }
    },

    // "a" + "b" -> "ab"
    BinaryExpression(p) {
      const { operator, left, right } = p.node;
      if (operator !== '+') return;
      if (t.isStringLiteral(left) && t.isStringLiteral(right)) {
        p.replaceWith(t.stringLiteral(left.value + right.value));
        concatFolds++;
      }
    },
  });

  stats.condFolds = condFolds;
  stats.boolFolds = boolFolds;
  stats.voidFolds = voidFolds;
  stats.concatFolds = concatFolds;
  log(`[step3] typeof 条件折叠 ${condFolds} / !字面量 ${boolFolds} / void 0 ${voidFolds} / 字符串拼接 ${concatFolds}`);

  writeAndRecheck(gen(ast), OUT);
}

// ============================================================
// main
// ============================================================
function main() {
  fs.mkdirSync(OUTDIR, { recursive: true });
  log('输入:', IN);
  log('输出目录:', OUTDIR);
  step1();
  step2();
  step3();
  log('\n===== 汇总 =====');
  for (const [k, v] of Object.entries(stats)) log(`  ${k}: ${v}`);
  log('完成:', OUT);
}

main();
