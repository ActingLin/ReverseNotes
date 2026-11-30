/**
 * ir_decoder_lib.js —— 易盾 ir.2.0.13.js 字符串解码器提取与复现
 *
 * 这个文件只做两件事：
 *   1) 从 AST 中自动定位混淆器的解码器（function y）和字符串数组（var a = [...]）
 *   2) 用纯 JS 复刻解码算法：自定义字符表 base64 -> %xx 序列 -> decodeURIComponent
 *
 * 解码器特征（本样本）：
 *   - 字符表 = "nozufdvtxsrgawjkelqcpyihbmNOZUFDVTXSRGAWJKELQCPYIHBM0123456789+/="
 *     即 26 个小写字母乱序 + 26 个大写字母乱序 + 数字 + "+/="
 *   - y(n) 先做自定义 base64 解码得到"字节串"，再逐字节转 %xx，
 *     最后 decodeURIComponent 还原 UTF-8
 *   - 结果缓存于 y.lLwBXA，缓存键 = 下标 + a[0]（a[0] 用原始未解码串做盐，仅影响缓存键）
 */
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');

const ALPHABET_RE = /^[A-Za-z0-9+/]{64}=$/;

// ---------- 通用工具 ----------

function parse(code) {
  const ast = parser.parse(code, { sourceType: 'script', errorRecovery: false });
  if (ast.errors && ast.errors.length) {
    throw new Error('parse errors: ' + ast.errors.map(e => e.message).join('; '));
  }
  return ast;
}

function subtreeContainsAlphabet(node) {
  let found = null;
  const walk = (n) => {
    if (found || !n || typeof n !== 'object') return;
    if (n.type === 'StringLiteral' && ALPHABET_RE.test(n.value)) {
      found = n.value;
      return;
    }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'start' || k === 'end') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  };
  walk(node);
  return found;
}

/**
 * 定位解码器与字符串数组。
 * 返回 { decoderPath, alphabet, arrayPath, arrayElements, arrayName }
 */
function extractDecoder(ast) {
  let decoderPath = null;
  let alphabet = null;

  traverse(ast, {
    FunctionDeclaration(p) {
      if (decoderPath) return;
      const a = subtreeContainsAlphabet(p.node);
      if (a) {
        decoderPath = p;
        alphabet = a;
        p.stop();
      }
    },
  });
  if (!decoderPath) throw new Error('未找到含自定义字符表的解码函数');

  // 解码器内部必然以 X[n] 读取数组；从该引用解析到 var X = [...] 声明
  let arrayName = null;
  decoderPath.traverse({
    MemberExpression(p) {
      if (arrayName) return;
      if (p.node.computed && t.isIdentifier(p.node.object) && t.isNumericLiteral(p.node.property)) {
        arrayName = p.node.object.name;
      }
    },
  });
  if (!arrayName) throw new Error('解码器内未找到数组下标访问');

  const binding = decoderPath.scope.getBinding(arrayName);
  if (!binding) throw new Error('无法解析数组绑定: ' + arrayName);
  const decl = binding.path;
  if (!decl.isVariableDeclarator() || !t.isArrayExpression(decl.node.init)) {
    throw new Error('数组绑定不是 ArrayExpression 变量声明');
  }
  const arrayElements = decl.node.init.elements;
  if (!arrayElements.every(el => t.isStringLiteral(el))) {
    throw new Error('字符串数组存在非字符串元素');
  }
  // 只读校验：绑定未被重新赋值
  if (!binding.constant) throw new Error('字符串数组绑定不是常量（可能有轮转/改写）');

  return { decoderPath, alphabet, arrayPath: decl, arrayElements, arrayName, decoderName: decoderPath.node.id.name };
}

// ---------- 解码算法复刻 ----------

/** 自定义字符表 base64 解码（逐字符 6bit 累积，输出字节串） */
function customBase64Decode(str, alphabet) {
  let t, r, out = '', e = 0, c = 0;
  while ((r = str.charAt(c++))) {
    r = alphabet.indexOf(r);
    if (~r && (t = e % 4 ? 64 * t + r : r, e++ % 4)) {
      out += String.fromCharCode(255 & (t >> ((-2 * e) & 6)));
    }
  }
  return out;
}

/** y(n) 的完整解码：base64 -> %xx -> decodeURIComponent */
function decodeString(encoded, alphabet) {
  const bytes = customBase64Decode(encoded, alphabet);
  let pct = '';
  for (let i = 0; i < bytes.length; i++) {
    pct += '%' + ('00' + bytes.charCodeAt(i).toString(16)).slice(-2);
  }
  return decodeURIComponent(pct);
}

/** 对数组全部元素解码，返回 Map<index, string> */
function buildDecodedTable(elements, alphabet) {
  const table = new Map();
  for (let i = 0; i < elements.length; i++) {
    table.set(i, decodeString(elements[i].value, alphabet));
  }
  return table;
}

module.exports = { parse, extractDecoder, customBase64Decode, decodeString, buildDecodedTable, ALPHABET_RE };
