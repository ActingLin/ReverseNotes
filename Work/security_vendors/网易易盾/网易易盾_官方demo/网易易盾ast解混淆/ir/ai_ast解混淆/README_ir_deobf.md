# ir.2.0.13.js 解混淆报告（网易易盾 NECaptcha Guardian）

> 相关：上报载荷 `n` / `d` 的生成与指纹采集清单见 [`README_ir_send_payload.md`](./README_ir_send_payload.md)。

## 一、结论先行

| 项目 | 结果 |
|---|---|
| 混淆家族 | **obfuscator.io 风格「全局字符串数组 + 自定义 base64 解码器」**，不是 JSVMP、不是控制流平坦化 |
| 规模 | 字符串数组 **1059** 项、`y(...)` 调用点 **2662** 处（去重下标 1059，全覆盖） |
| 还原结果 | `ir_deobf.js`：3428 行 / 137,939 字节，所有字符串可读，解码器与数组已删除 |
| 验证 | 解码器 **1059/1059** 差分一致（vm 执行原始解码器 vs 纯 JS 复刻）；产物 parse 0 error；残留 `y()` 调用 0、解码器特征 0 |
| 未做 | 浏览器运行时差分（依赖 DOM/Canvas/WebGL）、标识符语义重命名 |

原文 4346 行 / 202,207 字节；还原后 3428 行 / 137,939 字节。

---

## 二、这个文件是什么

webpack 2 风格 bundle，共 3 个模块，模块 0 是全部主体：

- **大部分篇幅是 core-js polyfill**（`© 2014-2024 Denis Pushkarev (zloirock.ru)`），包括
  `Array.prototype.find/findIndex`、`Object.defineProperty`、regenerator 运行时、
  `Symbol`、`Promise`、`Reflect` 等补齐代码。
- **业务部分是易盾 NECaptcha Guardian JS SDK**：
  - 导出：`ai.createNECaptchaGuardian = Hr`（`ir_deobf.js:3416`）
  - 主流程：`Hr(n)` → `new Wm(n)` → `getToken()` → `send()`（`ir_deobf.js:1536`、`3311`）
  - `send()` 内部组包 `{ onlineTimes, encDeviceStatus, encDeviceId, sessionId }`，
    用 CRC32（查表 256 项）+ 自定义分组逻辑生成 `fd6a43ae...` 相关摘要（`ir_deobf.js:3333` 起）
  - 指纹采集 API 对象（`ir_deobf.js:1631`）：
    `getUserAgent / getCanvasInfo / getWebGLHash / getWebGLRenderer / getAudioHash /
     getMathHash / getAdBlock / getDevtools / getBotTools / getDeviceMemory / getBattery /
     getClientIP / getIntranetClientIP / getIncognito ...`
  - WebGL / Canvas 指纹在 `ir_deobf.js:1197-1260`
  - 网络层是手写 XHR 包装（`ir_deobf.js:458-462`）

---

## 三、混淆手法拆解

### 3.1 字符串数组

```js
var h = ..., a = ["ZtsYUv90FhoG", "mAGPmfGPmvy4", ...]; // 1059 项
```

- 每项都是**自定义 base64 密文**，不是普通可读字符串。
- **没有轮转**：无 `a.push / a.shift / a.splice / a[i] = ...`，
  Babel 绑定分析 `binding.constant === true`，因此可以完全静态内联，不需要执行原文件。

### 3.2 解码器 `function y(n, t)`

```js
function y(n, t) {
    n -= 0;
    var r = a[n];
    if (void 0 === y.hnrjbR) {
        var i = function(n) { /* 自定义 base64 解码 */ };
        y.VxdsAA = function(n) { /* 字节串 -> %xx -> decodeURIComponent */ };
        y.lLwBXA = {};          // 结果缓存
        y.hnrjbR = !0;          // 初始化标记
    }
    var u = a[0], e = n + u, c = y.lLwBXA[e];
    return void 0 === c ? (r = y.VxdsAA(r), y.lLwBXA[e] = r) : r = c, r;
}
```

字符表（65 字符，最后一位是填充符 `=`）：

```
nozufdvtxsrgawjkelqcpyihbmNOZUFDVTXSRGAWJKELQCPYIHBM0123456789+/=
```

解码算法三步：

1. **自定义字母表 base64 解码**：逐字符查表得 6bit，按标准 base64 的位移规则
   （`t >> ((-2*e) & 6)`）拼出字节串；
2. **字节串 → `%xx` 序列**：`("%" + hex).slice(-2)`；
3. **`decodeURIComponent`**：把 `%xx` 还原成 UTF-8 文本。

> 为什么能处理中文：第 3 步就是 UTF-8 解码。本样本 1059 项里只有 1 项含非 ASCII
> （`© 2014-2024 Denis Pushkarev (zloirock.ru)`），其余都是 ASCII。
>
> `a[0]`（原始密文 `"ZtsYUv90FhoG"`）只用作缓存键的盐（`n + a[0]`），
> 不影响解码结果；`y.lLwBXA` 是纯缓存 map。

### 3.3 调用点特征

- 2662 处 `y(数字)`，下标 0–1058 全部被使用（无死条目）。
- 其中 **2 处实参是条件表达式**，不能直接用数字下标替换：

```js
// 原始
y(l ? 115 : 116)
y(ry(y(924)) ? 925 : ry(y(926)) ? 927 : ...)

// 还原时先做"条件实参展开"，再逐分支内联：
l ? "application/x-www-form-urlencoded" : "text/plain"
ry("Bun/") ? "BUN" : ry("Cloudflare-Workers") ? "CLOUDFLARE" : ...  // Runtime 识别链
```

### 3.4 哪些"看起来像混淆"其实是正常代码

| 现象 | 真实性质 | 处理 |
|---|---|---|
| `switch (r.label) { case 0: ... }` | regenerator 编译 async/generator 的状态机 | 保留，不展开 |
| `Function("return this")()` | 老式 `globalThis` 兜底 | 保留 |
| `"undefined" == typeof X ? "undefined" : h(X)` | core-js 的 `_typeof` 兼容写法（h 就是 typeof shim） | 可安全折叠为 `typeof X` |
| `v(x)` | 带 `Symbol` 判断的 typeof 变体 | 保留 |
| `!0` / `!1` / `void 0` | 压缩器产物 | 折叠为 `true/false/undefined` |

---

## 四、还原流水线（每轮 generate → 重新 parse 校验）

脚本：`deobf_ir.js`，公共库：`ir_decoder_lib.js`。

| 轮次 | pass | 关键动作 | 统计 | 产物 |
|---|---|---|---|---|
| step1 | 字符串恢复 | `y(数字)` → 字符串字面量；`y(条件表达式)` → 条件表达式 + 分支递归内联 | 替换 2662 处（条件实参 2 处），跳过 0 | `ir_step1_strings.js` |
| step2 | 结构清理 + 成员规范化 | 校验解码器/数组无外部引用后删除 `function y` 与 `var a=[...]`；`obj["prop"]` → `obj.prop` | 删解码器 1、数组 1；成员转换 2001 | `ir_step2_norm.js` |
| step3 | 常量折叠 | `h(x)` → `typeof x`（core-js typeof shim）；`typeof` 条件折叠；`!0/!1`、`void 0`、字符串拼接 | h 内联 33；条件折叠 25；布尔 169；void 89 | `ir_deobf.js` |

### 实现要点（也是本样本最容易做错的地方）

1. **解码器定位不能硬编码行号**：脚本遍历 `FunctionDeclaration`，
   找到子树上含 `^[A-Za-z0-9+/]{64}=$` 字符表的函数，再从函数体里的
   `X[n]` 反查 `var X = [...]` 声明；并断言 `binding.constant === true`（无轮转）。
2. **字符串数组的引用判定必须用 binding，不能按名字数**：
   `ir_step1_strings.js` 里存在 20 处**其他作用域**的同名局部变量 `a`
   （如 `a = n.prototype`），按名字统计会误判"数组仍有外部引用"。
   正确做法：`binding.referencePaths` 逐个判断是否位于解码器 AST 子树内。
3. **条件实参要先展开**：`y(cond ? 115 : 116)` 直接当数字下标会找不到；
   递归把实参里的条件表达式拆成 `cond ? y(115) : y(116)`，再由同一 visitor 处理内层调用。
4. **`h(x)` 内联前要验证**：`h` 是 core-js 的 typeof shim
   （`var h = ... ? function(n){return typeof n} : ...`），
   仅当绑定是 `constant` 且**全部 33 处引用都是单参调用**时才替换为 `typeof`。
5. **成员访问规范化只处理合法标识符**：`/^[A-Za-z_$][A-Za-z0-9_$]*$/`；
   `obj["@@iterator"]` 这类键保持方括号形式。
6. **`void 0` 只折叠字面量实参**：`void t.then(n)` / `void r(v)` 是有意的
   "返回 undefined 并执行副作用"写法，不能动。
7. **每轮大改后重新 parse**：`writeAndRecheck()` 内置闸门，产物解析失败立即终止。

### 刻意没做的事（保语义）

- 没有对 `v()` 这类 Symbol 感知的 typeof 变体做内联；
- 没有展开 regenerator 状态机、没有做标识符语义重命名；
- 没有合并/内联对象分发表（本样本不存在此类结构）；
- 没有执行整份文件——只在隔离 vm 中执行了"数组 + 解码函数"用于差分。

---

## 五、验证方法与结果

`verify_ir_decode.js`：

1. **差分验证**：从原始文件只抽取 `var a = [...]` 和 `function y(...)`，
   在 `vm.createContext({})` 中执行（无 require / 无网络 / 无 DOM，5s 超时），
   对 1059 个下标与 `ir_decoder_lib.js` 的纯 JS 复刻逐项比对
   → **1059/1059 一致**。
2. **产物静态复核**：最终文件重新 parse 通过；残留 `y()` 调用 0；
   `VxdsAA|lLwBXA|hnrjbR|nozufdvtx...` 特征 0。
3. **未验证项**：整文件浏览器运行时行为（依赖 Canvas/WebGL/storage），
   本轮只保证字符串替换与常量折叠的等价性，不宣称"SDK 已可离线运行"。

---

## 六、产物清单

| 文件 | 说明 |
|---|---|
| `ir.2.0.13.js` | 原始样本（未修改） |
| `ir_decoder_lib.js` | 解码器提取 + 解码算法复刻（自动找字符表/数组） |
| `deobf_ir.js` | 三轮还原主脚本，可传参 `node deobf_ir.js in.js outdir` |
| `ir_step1_strings.js` | 中间产物：字符串已恢复，解码器/数组仍在 |
| `ir_step2_norm.js` | 中间产物：解码器/数组已删，成员访问已规范化 |
| `ir_deobf.js` | **最终产物**：阅读版 |
| `ir_strings_decoded.json` | 1059 项 `下标 → 明文` 对照表 |
| `verify_ir_decode.js` | 解码器差分 + 产物残留复核 |

## 七、复跑命令

```bash
# 依赖仓库根目录的 @babel/*（本目录向上查找可命中）
node deobf_ir.js ir.2.0.13.js .
node verify_ir_decode.js ir.2.0.13.js ir_deobf.js
```

## 八、残留结构与下一轮建议

- **短标识符**是压缩器改名，不是混淆器特有；如需精读，优先给业务层
  （`Wm`、`Vr`、`Wr`、`Hr`、`ou` 指纹对象）做语义重命名，core-js 部分不建议动。
- `v()`（Symbol 感知 typeof）共 48 处引用，保留可读性尚可。
- regenerator 的 `switch (label)` 状态机是编译产物，若要还原成 `async/await`
  需另一套 babel 插件逆向，不是本轮目标。
- 若目标是协议复现（拿 token）：从 `ir_deobf.js:1536` 的 `getToken` →
  `3311` 的 `send` → `3333` 的 CRC32/加密链切入，指纹采集只需按 `send` 组包字段
  挑选对应 `ou.getXxx` 实现。
