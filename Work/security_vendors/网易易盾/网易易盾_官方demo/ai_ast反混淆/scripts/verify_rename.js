/**
 * verify_rename.js
 * 目的: 证明"重命名前后语义等价"。
 *
 * 方法: 名字无关的绑定图规范化 (binding-graph canonicalization)
 *   1. 对两份代码分别 parse
 *   2. 把所有 binding 按遍历顺序分配规范 ID (B0, B1, ...)
 *   3. 把所有 identifier 替换为其绑定到的规范 ID; 无绑定的全局引用保持原名
 *   4. 属性名 / 标签 / 非计算成员访问一律不动
 *   5. 生成代码字符串并逐字节比较
 *
 * 若两份输出完全一致 => 重命名只改写了名字，未改变任何绑定关系与代码结构。
 *
 * 用法: node scripts/verify_rename.js <before.js> <after.js>
 */
const fs = require('fs');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generate = require('@babel/generator').default;
const t = require('@babel/types');

const before = process.argv[2];
const after = process.argv[3];
const flags = process.argv.slice(4);
const NORM_BOOL = flags.includes('--norm-bool');
const NORM_MEMBER = flags.includes('--norm-member');
const NORM_LABEL = flags.includes('--norm-label');
if (!before || !after) {
  console.error('用法: node scripts/verify_rename.js <before.js> <after.js> [--norm-bool]');
  console.error('  --norm-bool:   比较前把 true/false 归一化为 !0/!1，用于验证布尔字面量还原的等价性');
  console.error('  --norm-member: 比较前把 obj[\'key\'] 归一化为 obj.key，用于验证 dot 化的等价性');
  process.exit(1);
}

function canonicalize(file) {
  const src = fs.readFileSync(file, 'utf8');
  const ast = parser.parse(src, {
    sourceType: 'unambiguous',
    errorRecovery: true,
    allowReturnOutsideFunction: true,
  });
  if (ast.errors && ast.errors.length) {
    console.error(`✗ ${file} 解析诊断 ${ast.errors.length} 条`);
    process.exit(2);
  }

  // ---- 1. 按遍历顺序给 binding 分配规范 ID ----
  const bindingId = new Map();
  traverse(ast, {
    Scopable(p) {
      const names = Object.keys(p.scope.bindings);
      // 同一 scope 内按声明位置排序(相对顺序不受名字长度影响)
      const bs = names
        .map((n) => p.scope.bindings[n])
        .sort((a, b) => (a.identifier.start || 0) - (b.identifier.start || 0));
      for (const b of bs) {
        if (!bindingId.has(b)) bindingId.set(b, 'B' + bindingId.size);
      }
    },
  });

  // ---- 2. 检查 shorthand(重命名的经典陷阱) ----
  let shorthandCount = 0;
  traverse(ast, {
    ObjectProperty(p) {
      if (p.node.shorthand) shorthandCount++;
    },
  });

  // ---- 3. 替换 identifier ----
  let replacedRefs = 0;
  traverse(ast, {
    Identifier(p) {
      const node = p.node;
      const par = p.parentPath;

      // 非计算属性名不动
      if (par.isMemberExpression() && par.node.property === node && !par.node.computed) return;
      if (par.isObjectProperty() && par.node.key === node && !par.node.computed) return;
      if (par.isObjectMethod() && par.node.key === node && !par.node.computed) return;
      if (par.isClassMethod() && par.node.key === node && !par.node.computed) return;
      // 标签不动
      if (par.isLabeledStatement() || par.isBreakStatement() || par.isContinueStatement()) return;
      // 导入导出等暂不涉及
      if (par.isImportSpecifier() || par.isExportSpecifier()) return;

      const binding = p.scope.getBinding(node.name);
      if (binding && bindingId.has(binding)) {
        node.name = bindingId.get(binding);
        replacedRefs++;
      }
    },
  });

  // ---- 4. 清理字面量 raw，消除引号/进制表示差异 ----
  traverse(ast, {
    NumericLiteral(p) {
      if (p.node.extra) { delete p.node.extra.raw; delete p.node.extra.rawValue; }
    },
    StringLiteral(p) {
      if (p.node.extra) { delete p.node.extra.raw; delete p.node.extra.rawValue; }
    },
  });

  // ---- 4b. 可选: 布尔字面量归一化回 !0/!1，用于跨"布尔还原 pass"比较 ----
  if (NORM_BOOL) {
    traverse(ast, {
      BooleanLiteral(p) {
        p.replaceWith(t.unaryExpression('!', t.numericLiteral(p.node.value ? 0 : 1)));
      },
    });
  }

  // ---- 4c. 可选: 成员访问归一化 obj['key'] -> obj.key，用于跨"dot 化 pass"比较 ----
  // 两边使用同一规则即可，故用宽松标识符规则(不排除保留字)
  if (NORM_MEMBER) {
    traverse(ast, {
      MemberExpression(p) {
        if (!p.node.computed) return;
        const prop = p.node.property;
        if (!t.isStringLiteral(prop)) return;
        if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(prop.value)) return;
        p.node.computed = false;
        p.node.property = t.identifier(prop.value);
      },
    });
  }

  // ---- 4d. 可选: 语句标签归一化，用于跨"标签重命名 pass"比较 ----
  if (NORM_LABEL) {
    const names = new Set();
    traverse(ast, {
      LabeledStatement(p) {
        names.add(p.node.label.name);
      },
      BreakStatement(p) {
        if (p.node.label) names.add(p.node.label.name);
      },
      ContinueStatement(p) {
        if (p.node.label) names.add(p.node.label.name);
      },
    });
    const map = new Map([...names].sort().map((n, i) => [n, 'L' + i]));
    traverse(ast, {
      LabeledStatement(p) {
        p.node.label.name = map.get(p.node.label.name);
      },
      BreakStatement(p) {
        if (p.node.label) p.node.label.name = map.get(p.node.label.name);
      },
      ContinueStatement(p) {
        if (p.node.label) p.node.label.name = map.get(p.node.label.name);
      },
    });
  }

  // comments:false —— 注释是纯标注，不参与语义比较(新增的模块 ID 注释不应造成差异)
  const out = generate(ast, {
    comments: false,
    jsescOption: { minimal: true, quotes: 'single' },
    compact: false,
  });
  return { code: out.code, bindingCount: bindingId.size, replacedRefs, shorthandCount };
}

console.log(`[verify] before = ${before}`);
const A = canonicalize(before);
console.log(`[verify]   bindings=${A.bindingCount} replacedRefs=${A.replacedRefs} shorthand=${A.shorthandCount} chars=${A.code.length}`);

console.log(`[verify] after  = ${after}`);
const B = canonicalize(after);
console.log(`[verify]   bindings=${B.bindingCount} replacedRefs=${B.replacedRefs} shorthand=${B.shorthandCount} chars=${B.code.length}`);

// ---- 比较 ----
if (A.code === B.code) {
  console.log('\n[verify] ✓✓ 绑定图与代码结构完全一致 —— 重命名保持语义等价');
  process.exit(0);
}

console.log('\n[verify] ✗ 规范化结果不一致，定位首个差异:');
const a = A.code, b = B.code;
const max = Math.max(a.length, b.length);
let i = 0;
while (i < max && a[i] === b[i]) i++;
const ctx = 220;
console.log(`  首个差异位置: ${i} (len ${a.length} vs ${b.length})`);
console.log(`  --- before ---`);
console.log('  ' + JSON.stringify(a.slice(Math.max(0, i - ctx), i + ctx)));
console.log(`  --- after ---`);
console.log('  ' + JSON.stringify(b.slice(Math.max(0, i - ctx), i + ctx)));

// 兜底: 用 diff 统计差异规模
let diffCount = 0;
for (let k = 0; k < max; k++) if (a[k] !== b[k]) diffCount++;
console.log(`  逐字符差异计 ${diffCount} / ${max}`);
process.exit(1);
