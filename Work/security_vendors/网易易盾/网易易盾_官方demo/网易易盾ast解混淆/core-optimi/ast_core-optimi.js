const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generator = require('@babel/generator').default;
const types = require('@babel/types');
const fs = require('fs');
const t = require("@babel/types");


// 解密字符串
var decrypted_string_func = function (arg) {
    let funcName1 = decrypted_string_funcName;  // a0_0x1e60(hex)
    let value1 = eval(funcName1 + "(" + arg + ")");
    return value1;
};

// path转Literal节点
function path_to_literal(path, value) {
    switch (typeof value) {
        case 'boolean':
            path.replaceWith(types.booleanLiteral(value));
            break;
        case 'string':
            path.replaceWith(types.stringLiteral(value));
            break;
        case 'number':
            path.replaceWith(types.numericLiteral(value));
            break;
        default:
            console.log("出现其他类型" + value + "类型:" + typeof value);
            console.log(value);
            break
    }
}

// 纯表达式：内联不会重复产生副作用
function isPure(node) {
    if (!node) return false;
    // 原始值：可以内联
    if (types.isNumericLiteral(node)) return true;
    if (types.isStringLiteral(node)) return true;
    if (types.isBooleanLiteral(node)) return true;
    if (types.isNullLiteral(node)) return true;
    if (types.isIdentifier(node)) return true;   // 只读标识符（注意：也可能是未初始化，配合下面位置检查）
    if (types.isUnaryExpression(node)) return isPure(node.argument);
    if (types.isBinaryExpression(node)) return isPure(node.left) && isPure(node.right);
    if (types.isTemplateLiteral(node)) return node.expressions.every(isPure);

    // 引用类型：不内联
    if (types.isObjectExpression(node)) return false;
    if (types.isArrayExpression(node)) return false;
    if (types.isFunctionExpression(node)) return false;
    if (types.isArrowFunctionExpression(node)) return false;
    if (types.isRegExpLiteral(node)) return false;
    if (types.isNewExpression(node)) return false;

    return false;
}

let encode_file = './core-optimi.m25b40.v2.28.5.js', decode_file = './3_core-optimi.js';
let js_code = fs.readFileSync(encode_file, {encoding: 'utf-8'});
let ast = parser.parse(js_code);


const stats = {
    numLiterals: 0,
    strLiterals: 0,
    boolFixed: 0,
    decryptString: 0,
    dotAccess: 0,
    skippedDot: 0,
    moduleCount: 0,
    paramRenamed: 0,
    paramSkipped: 0,
    expandIIFE: 0,
};
const fix_info = {

};

/*
* 第一套混淆逻辑--运行时解密的字符串
* */
// 初始化
traverse(ast, {
    Program(path) {
        // 定位字符串数组和解密函数
        var dist_path = path.node.body[0].expression.callee.body.body;
        var big_arr = dist_path[0];
        var decode_str_func = dist_path[1];
        // console.log(generator(big_arr).code);
        // console.log(generator(decode_str_func).code);

        // 加载到内存中
        const big_arr_code = generator(big_arr).code;
        const decode_str_func_code = generator(decode_str_func).code;
        const global_eval_code = big_arr_code + "\n" + decode_str_func_code + "\n";
        eval(global_eval_code);

        // 解密函数的函数名
        decrypted_string_funcName = decode_str_func.id.name;
        // console.log(decrypted_string_funcName); // a0_0x1e60
        globalThis[decrypted_string_funcName] = eval(decrypted_string_funcName);   // 挂到 globalThis

        // 只保留最后一条（业务代码），把前 2 条初始化语句删掉
        path.node.body[0].expression.callee.body.body = [dist_path[dist_path.length - 1]];
    }
});
// 还原运行时解密的字符串
traverse(ast, {
    CallExpression(path) {
        var node = path.node;
        if (node.callee == undefined || node.arguments == undefined) return;    // 被调用且有传参
        if (node.arguments.length !== 1 || !types.isNumericLiteral(node.arguments[0])) return;  // 一个参数且是数字字面量
        if (node.callee.name == decrypted_string_funcName) {   // 判断函数名 直接调a0_0x1e60(hex)
            let arg = node.arguments[0].value;
            let value = decrypted_string_func(arg);
            // console.log("解密:", value);
            stats.decryptString++;
            path_to_literal(path, value);   // 转Literal节点
        }
    }
});
console.log(`[step1] 解密并替换所有 decode(hex) 调用为字符串字面量 = ${stats.decryptString}`);
/*
* 第二套混淆逻辑--数组成员访问混淆还原 (在module 59) 类型同第一套但采用另一种方案

!function () {
    //function body
}();
这个 IIFE 没有参数，如果 IIFE 内部没有 this、arguments、顶层 return，也没有依赖私有作用域的同名变量，那么可以去掉，如果有的话要换更保守的方法
先删除/展开无参自执行函数，为后续数组成员访问还原做准备
混淆代码常把数组定义和数组访问逻辑包裹在IIFE中，先展开IIFE，让数组声明变为同级语句
方便后续通过作用域绑定和固定数字下标 把a[0x1]访问替换成真实字面量
*/
// 展开IIFE
traverse(ast, {
    ExpressionStatement(path) {
        var expression = path.node.expression;
        if (!t.isUnaryExpression(expression)) return;
        if (!t.isFunctionExpression(expression.argument.callee)) return;
        if (expression.argument.callee.params.length !== 0) return;
        console.log(`   IIFE起始行：${path.node.loc.start.line}`)
        stats.expandIIFE++;
        path.replaceInline(expression.argument.callee.body.body);
    }
});
console.log(`[step2] 展开IIFE = ${stats.expandIIFE}`);
// 数组成员访问混淆还原
traverse(ast, {
    /* 匹配特征声明
    前一句 解密器
    var _0x5a2e3f = new _0x16dcc6().f,
      _0x3dd978 = new _0x16dcc6().m,
      _0x1a9573 = new _0x16dcc6().f,
      _0x55b8af = new _0x16dcc6().f,
      _0x9605fd = new _0x16dcc6().f;
    后一句 两个加密后的大的字符串数组
    再后一句 大的下标数字数组

     */
    VariableDeclaration(path) {
        if (path.node.declarations.length !== 5) return;
        const type_sign = path.node.declarations.every(function (node) {
            return node.type === 'VariableDeclarator' &&
                node.init &&
                node.init.type === 'MemberExpression' &&
                node.init.object.type === "NewExpression";

        });
        if (!type_sign) return;
        // 取相邻上下文构造 eval 环境
        let const_func_path = path.getPrevSibling();
        let var_str_array_path = path.getNextSibling();
        let var_num_array_path = var_str_array_path.getNextSibling();

        let aa = generator(const_func_path.node).code;      // 注意 generator 只接受 Node, 不能传 NodePath
        let bb = generator(var_str_array_path.node).code;
        let cc = generator(var_num_array_path.node).code;
        let dd = generator(path.node).code;     // 被匹配的 5 条声明: 字符串数组初始化要用到它们
        let code1 = aa + "\n" + dd + "\n" + bb + "\n" + cc;
        eval(code1);

        let var_array_path = [];
        let first_arr_path = var_str_array_path.get('declarations.0');
        var_array_path.push(first_arr_path);
        let second_arr_path = var_str_array_path.get('declarations.1');
        var_array_path.push(second_arr_path);
        let third_arr_path = var_num_array_path.get('declarations.0');
        var_array_path.push(third_arr_path);
        // console.log(var_array_path.toString());

        var_array_path.map(function (_path) {
            let var_array_name = _path.node.id.name;
            let binding = _path.scope.getBinding(var_array_name);
            // step7 的 replaceInline 把声明搬进了模块函数, 但 Babel 的 NodePath/Scope 有
            // 跨 traverse 的缓存(lib/cache.js 的 pathsCache), 这里拿到的是旧 Scope,
            // 查不到新搬进来的 var 绑定, 需要强制重爬
            if (!binding) {
                _path.scope.crawl();
                binding = _path.scope.getBinding(var_array_name);
            }
            if (!binding || !binding.constant) return;
            binding.referencePaths.map(function (path_) {
                let parent_path = path_.parentPath;
                if (parent_path.node.type !== 'MemberExpression') return;
                if (parent_path.node.property.type !== 'NumericLiteral') return;
                parent_path.replaceWith(t.valueToNode(eval(generator(parent_path.node).code)));
            });
        });
        // 用完后再删，从后往前删，避免兄弟索引错位
        var_num_array_path.remove();
        var_str_array_path.remove();
        path.remove();
        const_func_path.remove();
    }
});


// 数值字面量还原为十进制, 字符串字面量还原转义 (\x20 -> 空格)
traverse(ast, {
    NumericLiteral(path) {
        if (path.node.extra) {
            delete path.node.extra.raw; // 删除原始数据 返回babel默认计算好的 也可以使用path.evaluate()
            stats.numLiterals++;
        }
    },
    StringLiteral(path) {
        if (path.node.extra) {
            delete path.node.extra.raw;
            stats.strLiterals++;
        }
    },
});
console.log(`[step3] 还原字符串字面量(\\x20 -> 空格) = ${stats.strLiterals}`);
console.log(`[step4] 数值字面量还原为十进制(0x1 -> 1) = ${stats.numLiterals}`);
// // !0 -> true,  !1 -> false
traverse(ast, {
    UnaryExpression(path) {
        if (path.node.operator !== '!') return; // 找到一元表达式的操作符
        const arg = path.node.argument;
        if (!t.isNumericLiteral(arg)) return;
        if (arg.value === 0) {
            path.replaceWith(t.booleanLiteral(true));
            stats.boolFixed++;
        } else if (arg.value === 1) {
            path.replaceWith(t.booleanLiteral(false));
            stats.boolFixed++;
        }
    },
});
console.log(`[step5] !0/!1 还原为布尔字面量 = ${stats.boolFixed}`);
// // 成员访问 dot 化 (有问题 待优化）
// const skippedSamples = [];
// const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;  // 判断一个字符串是不是合法的 JS 标识符名字
// // ES 保留字作为属性名在现代引擎合法，但为避免生成器/旧环境歧义，保守跳过
// const RESERVED = new Set([
//     'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
//     'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import',
//     'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true',
//     'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'await',
// ]);
// traverse(ast, {
//     MemberExpression(path) {
//         if (!path.node.computed) return;    // 不是 a[...] 的形式就跳过
//         const prop = path.node.property;
//         if (!t.isStringLiteral(prop)) return;   // 不是字符串字面量就跳过 _0x4074a6[_0x19c082]['exports']
//         const key = prop.value;
//         if (!IDENT_RE.test(key) || RESERVED.has(key)) {
//             stats.skippedDot++;
//             if (skippedSamples.length < 5) skippedSamples.push(generator(path.node).code + '  (ES 保留字作为属性名)');
//             return;
//         }
//         // object 为数字字面量时不可 dot 化: 1.toString 语法错误
//         const obj = path.node.object;
//         if (t.isNumericLiteral(obj)) {
//             stats.skippedDot++;
//             if (skippedSamples.length < 5) skippedSamples.push(generator(path.node).code + '  (数字字面量作 object)');
//             return;
//         }
//         path.node.computed = false; // a.b 形式
//         path.node.property = t.identifier(key); // 转_0x4074a6[_0x19c082].exports
//         stats.dotAccess++;
//     },
// });
// console.log(`[step6] dot 化成员访问 = ${stats.dotAccess}, 跳过 = ${stats.skippedDot}`);
// // skippedSamples.forEach((s) => console.log(`    跳过样例: ${s}`));

// 逗号表达式 常量内联
const splitNames = new Set();
// ---------- 阶段 1：拆分逗号声明 ----------
traverse(ast, {
    VariableDeclaration(path) {
        if (path.node.declarations.length <= 1) return;

        const kind = path.node.kind; // 'var'
        for (const decl of path.node.declarations) {
            if (t.isIdentifier(decl.id)) {
                splitNames.add(decl.id.name);   // 收集变量名
            }
        }
        // 转为var声明节点 单个declaration
        const newNodes = path.node.declarations.map(decl =>
            t.variableDeclaration(kind, [decl])
        );
        path.replaceWithMultiple(newNodes); // 替换原来的节点
        path.skip(); // 防重复处理本次替换出的节点
    }
});
// ---------- 阶段 2：常量内联 + 删除声明 ----------
traverse(ast, {
    VariableDeclaration(path) {
        if (path.node.declarations.length !== 1) return;    // 前面已经将var a=1,b=[];转为var a=1;var b=[];

        const decl = path.node.declarations[0];
        if (!t.isIdentifier(decl.id) || !decl.init) return; // 过滤 var声明左边不是变量名标识符和右边没有初始化值的

        const name = decl.id.name;
        if (!splitNames.has(name)) return; // 只处理从逗号声明里拆出来的

        /*
        path.scope.getBinding(name) 的作用是：
        从当前作用域开始，沿着作用域链向上查找，找到变量 name 的声明（绑定），
        并返回一个包含该变量所有信息的 Binding 对象 (信息包含 所有"这个变量被引用、赋值"的节点)。
        如果找不到，就返回 undefined。
        */
        const binding = path.scope.getBinding(name);    // 找到变量声明
        if (!binding) return;   // 如果找不到绑定，说明这个变量可能是在其他地方定义的，直接跳过

        // 关键：被重新赋值的变量不动
        if (!binding.constant) return;

        const inlineFunctions = false;  // 是否也内联函数表达式（默认 false，避免膨胀）
        const init = decl.init;         // var a=1; 右边的1(node节点)
        const canInline = isPure(init) || (inlineFunctions && types.isFunctionExpression(init));
        if (!canInline) return;

        // 保证所有引用都在声明之后（var 提升时声明前引用是 undefined）
        const refs = binding.referencePaths.slice();    // 这个变量的所有“引用点”（读取这个变量的每一处代码位置） slice()快照所有引用点 防漏替换
        for (const ref of refs) {
            if (ref.removed) continue;
            if (ref.node.start != null && init.start != null &&
                ref.node.start < init.start) {
                return; // 有“声明前引用”，保守不内联
            }
        }

        // 先把所有引用替换成 init 的副本
        for (const ref of refs) {
            if (ref.removed) continue;  // 跳过已失效的
            ref.replaceWith(t.cloneNode(init, true));
        }

        // 再删除原声明
        path.remove();
    }
});
// webpack 模块数组识别
const MODULE_PARAM_NAMES = ['module', 'exports', 'require'];
let moduleArrayFound = false;
const skipSamples = [];
traverse(ast, {
    CallExpression(path) {
        const callee = path.node.callee;
        const args = path.node.arguments;
        if (!t.isFunctionExpression(callee) && !t.isArrowFunctionExpression(callee)) return;
        if (args.length < 1 || !t.isArrayExpression(args[0])) return;

        const elements = args[0].elements;
        const fnElems = elements.filter((e) => t.isFunctionExpression(e) || t.isArrowFunctionExpression(e));
        // 结构判定: 至少 5 个元素且九成以上是函数
        if (elements.length < 5 || fnElems.length / elements.length < 0.9) return;

        moduleArrayFound = true;
        stats.moduleCount = elements.length;

        elements.forEach((elem, idx) => {
            if (!t.isFunctionExpression(elem)) return;
            const fnPath = path.get('arguments.0.elements.' + idx);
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
                    stats.paramSkipped++;
                    if (skipSamples.length < 5) skipSamples.push(`module ${idx} param${i} ${param.name} (非 param binding)`);
                    return;
                }
                // 冲突检查: 目标名已被本 scope 其他 binding 占用
                const existing = scope.getOwnBinding ? scope.getOwnBinding(target) : scope.bindings[target];
                if (existing && existing !== ownBinding) {
                    stats.paramSkipped++;
                    if (skipSamples.length < 5) skipSamples.push(`module ${idx} param${i} ${param.name} -> ${target} (名字冲突)`);
                    return;
                }
                try {
                    scope.rename(param.name, target);
                    stats.paramRenamed++;
                } catch (e) {
                    stats.paramSkipped++;
                    if (skipSamples.length < 5) skipSamples.push(`module ${idx} param${i} ${param.name} -> ${target} (${e.message})`);
                }
            });
        });
        path.stop();
    },
});
console.log(`[step7] 识别到 webpack 模块数组: ${stats.moduleCount} 个模块,重命名：${stats.paramRenamed},跳过重命名：${stats.paramSkipped}`);


let {code} = generator(ast, opts = {jsescOption: {"minimal": true}});
fs.writeFile(decode_file, code, (err) => {
});

// function main() {
//
// }
//
// main();