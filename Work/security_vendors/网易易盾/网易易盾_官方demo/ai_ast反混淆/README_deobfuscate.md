# origin.js AST 解混淆交付说明

## 1. 家族判定

**命中家族：`javascript-obfuscator` (obfuscator.io)**，非 sojson / awsc / jjencode。

判定依据（两类独立证据）：

| 证据 | 具体特征 |
|---|---|
| 自定义字符表 base64 | `'kyclmxfigrhbswquanzevpjotdKYCLMXFIGRHBSWQUANZEVPJOTD0123456789+/='` —— 标准 base64 表被替换，是 obfuscator 的 `stringArrayEncoding` 特征 |
| 解密函数骨架 | 单字符串数组 `a0_0x3d6e`(1545 项) + 唯一解密函数 `a0_0x1e60`，带 `lInzJz` 初始化标记与 `UnDJmF` 结果缓存对象 |
| 二次解码形态 | `base64自定义表解码 → 逐字节 %XX → decodeURIComponent`，obfuscator 处理 UTF-8 中文的标准写法 |

**排除项**：无数组旋转 IIFE（`while(!![])` 0 处）、无 `debugger`、无 `setInterval` 反调试、无控制流平坦化（全文件仅 1 处 `while`，35 处 `switch` 属正常业务密度）。

**业务本体**：webpack 打包的 **网易易盾 NECaptcha 2.28.5**（`fn1.p = '/2.28.5/'`），77 个模块。

> 注：`_0x3abb26` / `_0x57dec8` 两个 64 元素字符表是**业务数据**（易盾 payload 字符编码表），非混淆残留，已原样保留。

## 2. Pipeline

```
origin.js
  └─ step1 字符串还原      4584 处调用 → 字面量；删除解密函数与数组
       └─ step2 规范化     十进制字面量 / 统一引号 / dot 化成员访问
            └─ step3 重命名 4369 个 binding，作用域感知、全局唯一
                 └─ step4 语义标注   布尔还原 / webpack 参数命名 / 标签重命名
                      └─ source/deobfuscated/origin_deobf.js
```

| pass | 脚本 | 关键动作 |
|---|---|---|
| step0 | `scripts/step0_family_detect.js` | 只解析统计，不改写。产出家族证据与规模报告 |
| step1 | `scripts/step1_string_restore.js` | 沙箱执行抽取出的解码函数；**独立重写等价解码器交叉验证 1545 项零偏差**；替换 4584 调用，0 未处理 |
| step2 | `scripts/step2_normalize.js` | 5882 数值 / 10791 字符串字面量规范化；7102 处 dot 化（跳过 68 处数字字面量作 object 的不安全场景） |
| step3 | `scripts/step3_rename.js` | 前置 eval/with 安全闸门；1768 个作用域、4369 binding 重命名，前缀携带类型（fn/p/obj/arr/v） |
| step4 | `scripts/step4_semantic.js` | 284 处 `!0`/`!1` → `true`/`false`；77 个 webpack 模块参数 → `module`/`exports`/`require` 并加 `/* module N */` 注释；1 处语句标签 |

## 3. 产物

| 文件 | 说明 |
|---|---|
| `source/original/origin.js` | 原始样本（未改动） |
| `source/deobfuscated/origin_deobf.js` | **最终阅读版**，548 KB / 7650 行 |
| `intermediate/origin_step1_strings.js` | 回退点：仅完成字符串还原 |
| `intermediate/origin_step2_normalized.js` | 回退点：+ 规范化（仍保留 `_0x` 原名，便于对照原文） |
| `intermediate/origin_step3_renamed.js` | 回退点：+ 重命名 |
| `intermediate/origin_rename_map.json` | 4369 条 `_0x → 新名` 映射，可按行号回查原始文件 |
| `intermediate/*_report.json` | 各 pass 统计数据 |

## 4. 等价性验证

重命名是唯一有静默破坏语义风险的一步。采用**名字无关的绑定图规范化法**（`scripts/verify_rename.js`）验证：
把两份代码的全部 binding 替换为规范 ID（B0, B1, …）后逐字节比较。

| 比较 | 变换内容 | 结果 |
|---|---|---|
| step1 → step2 | 字面量规范化 + dot 化 | ✓ 逐字节一致 |
| step2 → step3 | 4369 binding 重命名 | ✓ 逐字节一致 |
| step3 → step4 | 布尔还原 + 参数命名 + 标签 | ✓ 逐字节一致 |

三次比较均为 `bindings=4369 replacedRefs=19093 shorthand=0`，规范化后代码完全一致 → **证明整条链未改变任何绑定关系与代码结构**。

配合验证：
- 每个 pass 输出都做 `generate → reparse` 闸门，全部 0 诊断
- step1 解码结果与独立重写的等价实现交叉比对，1545 项零偏差
- 锚点校验：`a0_0x1e60(0)` → `'exports'`、`a0_0x1e60(1)` → `'/2.28.5/'`（与 webpack 语义吻合）

## 5. 残留结构

**自动化残留已全部清零**：`_0x` 标识符 0 处、`!0`/`!1` 0 处、十六进制字面量 0 处。

仍需人工处理的（不属于 AST 变换范畴）：

1. **机械命名无业务语义**。`fn223`、`v2085` 只保证唯一性，不含含义。要读懂算法需按需人工重命名关键函数。
2. **易盾反调试段未清理**。含 Selenium / PhantomJS / WebDriver 特征检测与 `window.parseInt`/`parseFloat` 劫持检测（约 6200 行附近）。属业务防护逻辑，本 skill 不做删除。
3. **`obj['动态key']` 形式的访问**无法 dot 化，仍为计算成员访问。
4. **字符串已还原但仍是字面量**。部分数组型数据（如编码字符表）本身就是业务数据，未做结构合并。

## 6. 复跑

```bash
node scripts/step0_family_detect.js source/original/origin.js intermediate
node scripts/step1_string_restore.js source/original/origin.js intermediate/origin_step1_strings.js intermediate
node scripts/step2_normalize.js     intermediate/origin_step1_strings.js intermediate/origin_step2_normalized.js intermediate
node scripts/step3_rename.js        intermediate/origin_step2_normalized.js intermediate/origin_step3_renamed.js intermediate
node scripts/step4_semantic.js      intermediate/origin_step3_renamed.js intermediate/origin_step4_semantic.js intermediate

# 等价性验证
node scripts/verify_rename.js intermediate/origin_step1_strings.js intermediate/origin_step2_normalized.js --norm-member
node scripts/verify_rename.js intermediate/origin_step2_normalized.js intermediate/origin_step3_renamed.js
node scripts/verify_rename.js intermediate/origin_step3_renamed.js intermediate/origin_step4_semantic.js --norm-bool --norm-label
```

## 7. 未做的高风险变换（有意保留）

- **未执行原始文件的任何 IIFE**。step1 只把解密函数与字符串数组两个节点抽取到独立 vm 上下文执行，不触碰 `window` / `document` / 网络，无副作用。
- **未做 dispatcher 内联 / while-switch 全展开**：本样本不存在控制流平坦化，无此需求。
- **未删除反调试与自卫代码**：会改变运行语义，超出"结构还原"范围。
- **未引入 `require` / `module.exports` 包装**，产物是纯阅读版，不承担调用职责。
