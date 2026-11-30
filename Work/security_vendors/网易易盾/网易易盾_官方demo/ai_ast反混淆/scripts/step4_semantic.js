/**
 * step4_semantic.js
 * 目标: 语义层可读性标注(均为语义等价变换)。
 *
 * pass:
 *  A. !0 -> true,  !1 -> false          (混淆器布尔字面量写法)
 *  B. webpack 模块数组识别: 模块函数参数命名为 module / exports / require
 *     - 结构判定: CallExpression, callee 为 FunctionExpression, arguments[0] 为 ArrayExpression
 *                 且元素绝大多数是 FunctionExpression
 *     - 模块 ID 即数组下标, 同时写入 leading comment 便于导航
 *
 * 用法: node scripts/step4_semantic.js <in.js> <out.js> [intermediateDir]
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generate = require('@babel/generator').default;
const t = require('@babel/types');

const input = process.argv[2] || 'intermediate/origin_step3_renamed.js';
const output = process.argv[3] || 'intermediate/origin_step4_semantic.js';
const interDir = process.argv[4] || 'intermediate';
const name = 'origin';

const code = fs.readFileSync(input, 'utf8');
console.log(`[step4] input = ${input} (${code.length} chars)`);

const ast = parser.parse(code, {
  sourceType: 'unambiguous',
  errorRecovery: true,
  allowReturnOutsideFunction: true,
});
if (ast.errors && ast.errors.length) {
  console.error(`[step4] ✗ 解析诊断 ${ast.errors.length} 条，停止:`);
  ast.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
  process.exit(2);
}
console.log('[step4] ✓ 解析无诊断');

// ---- A. 布尔字面量 ----
let boolFixed = 0;
traverse(ast, {
  UnaryExpression(p) {
    if (p.node.operator !== '!') return;
    const arg = p.node.argument;
    if (!t.isNumericLiteral(arg)) return;
    if (arg.value === 0) {
      p.replaceWith(t.booleanLiteral(true));
      boolFixed++;
    } else if (arg.value === 1) {
      p.replaceWith(t.booleanLiteral(false));
      boolFixed++;
    }
  },
});
console.log(`[step4] !0/!1 还原为布尔字面量 = ${boolFixed}`);

// ---- B. webpack 模块数组识别 ----
const MODULE_PARAM_NAMES = ['module', 'exports', 'require'];
let moduleArrayFound = false;
let moduleCount = 0;
let paramRenamed = 0;
let paramSkipped = 0;
const skipSamples = [];

traverse(ast, {
  CallExpression(p) {
    const callee = p.node.callee;
    const args = p.node.arguments;
    if (!t.isFunctionExpression(callee) && !t.isArrowFunctionExpression(callee)) return;
    if (args.length < 1 || !t.isArrayExpression(args[0])) return;

    const elements = args[0].elements;
    const fnElems = elements.filter((e) => t.isFunctionExpression(e) || t.isArrowFunctionExpression(e));
    // 结构判定: 至少 5 个元素且九成以上是函数
    if (elements.length < 5 || fnElems.length / elements.length < 0.9) return;

    moduleArrayFound = true;
    moduleCount = elements.length;
    console.log(`[step4] 识别到 webpack 模块数组: ${elements.length} 个模块`);

    elements.forEach((elem, idx) => {
      if (!t.isFunctionExpression(elem)) return;
      const fnPath = p.get('arguments.0.elements.' + idx);
      if (!fnPath || !fnPath.node) return;

      // 标注模块 ID (数组下标即 webpack 模块 ID)
      const leading = (elem.leadingComments || []).map((c) => c.value.trim());
      if (!leading.includes('module ' + idx)) {
        t.addComment(elem, 'leading', ' module ' + idx + ' ', false);
      }

      // 参数语义命名
      const params = fnPath.node.params;
      const scope = fnPath.scope;
      params.forEach((param, i) => {
        if (i >= MODULE_PARAM_NAMES.length) return;
        if (!t.isIdentifier(param)) return;
        const target = MODULE_PARAM_NAMES[i];
        if (param.name === target) return;

        const curBinding = scope.getBinding(param.name);
        // 参数在自己的函数 scope 内, getOwnBinding 更精确
        const ownBinding = scope.getOwnBinding ? scope.getOwnBinding(param.name) : scope.bindings[param.name];
        if (!ownBinding || ownBinding.kind !== 'param') {
          paramSkipped++;
          if (skipSamples.length < 5) skipSamples.push(`module ${idx} param${i} ${param.name} (非 param binding)`);
          return;
        }
        // 冲突检查: 目标名已被本 scope 其他 binding 占用
        const existing = scope.getOwnBinding ? scope.getOwnBinding(target) : scope.bindings[target];
        if (existing && existing !== ownBinding) {
          paramSkipped++;
          if (skipSamples.length < 5) skipSamples.push(`module ${idx} param${i} ${param.name} -> ${target} (名字冲突)`);
          return;
        }
        try {
          scope.rename(param.name, target);
          paramRenamed++;
        } catch (e) {
          paramSkipped++;
          if (skipSamples.length < 5) skipSamples.push(`module ${idx} param${i} ${param.name} -> ${target} (${e.message})`);
        }
      });
    });
    p.stop();
  },
});

if (!moduleArrayFound) {
  console.log('[step4] 未识别到 webpack 模块数组，跳过语义命名');
} else {
  console.log(`[step4] 模块参数语义命名 = ${paramRenamed}, 跳过 = ${paramSkipped}`);
  skipSamples.forEach((s) => console.log(`    跳过: ${s}`));
}

// ---- C. 语句标签重命名 ----
// 标签不是 binding，scope.rename 不覆盖，单独处理。
// 标签作用域即其标注语句的子树，故只需在该子树内改写 break/continue。
let labelFixed = 0;
traverse(ast, {
  LabeledStatement(p) {
    const old = p.node.label.name;
    if (!/^_0x[0-9a-f]+$/.test(old)) return;
    const neu = 'label' + (++labelFixed);
    p.node.label.name = neu;
    p.traverse({
      BreakStatement(bp) {
        if (bp.node.label && bp.node.label.name === old) bp.node.label.name = neu;
      },
      ContinueStatement(cp) {
        if (cp.node.label && cp.node.label.name === old) cp.node.label.name = neu;
      },
    });
  },
});
console.log(`[step4] 语句标签重命名 = ${labelFixed}`);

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
  console.error(`[step4] ✗ 输出重解析出现 ${recheck.errors.length} 条诊断，不写出:`);
  recheck.errors.slice(0, 10).forEach((e, i) => console.error(`  ${i + 1}. ${e.message}`));
  process.exit(2);
}
console.log('[step4] ✓ 输出重解析无诊断');

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, out.code, 'utf8');
console.log(`[step4] 输出 = ${output} (${out.code.length} chars)`);

fs.mkdirSync(interDir, { recursive: true });
fs.writeFileSync(
  path.join(interDir, `${name}_step4_report.json`),
  JSON.stringify({ input, output, boolFixed, moduleArrayFound, moduleCount, paramRenamed, paramSkipped, skipSamples, outSizeChars: out.code.length }, null, 2),
  'utf8'
);
