# ir SDK 上报载荷分析：`n: G()` 与 `d: v()` 的生成来源

> 分析对象：`ir_deobf.js`（由 `ir.2.0.13.js` 解混淆得到，见 `README_ir_deobf.md`）
> 结论行号均指 `ir_deobf.js`。

## 0. 结论速览

| 字段 | 生成方式 | 是否采集浏览器数据 |
|---|---|---|
| `p` | `context.appId`（productId） | 否 |
| `v` | `context.sdkVersion`，固定 `"2.0.13_yanzhengma"` | 否 |
| `vk` | `context.versionKey`，固定 `"d44593ca"` | 否 |
| `n` | `G()`：UUID v4，`Math.random()` 生成 | **否** |
| `d` | `v()`：75 项指纹 + 14 项上下文 + 13 项行为计数，编码成二进制条目后乱序加密 | **是** |

请求：`POST {apiServer}/v4/j/up`，默认 `https://ir-sdk.dun.163.com` / `https://ir-sdk.dun.163yun.com`。

响应：`tk` = token，`td` = trackId，`ed2` = 加密设备 ID。

---

## 1. 作用域校正（最容易看错的地方）

`send()` 定义在 `Wm` 内（`ir_deobf.js:3272`、`3311`），其中的 `G` / `v` 都被**同名局部绑定遮蔽**。
用 Babel binding 解析（`scope.getBinding`）得到：

| 调用 | 绑定位置 | 实际含义 |
|---|---|---|
| `G()` @3386 | `ir_deobf.js:184` `function G()` | UUID v4 生成器（工厂内局部函数） |
| `v()` @3387 | `ir_deobf.js:3314` `var ... v ...`（3314 行的 `var` 列表） | 加密函数，在 case 2 中（3331 行）被赋值为零参函数 |
| `a` | case 2 `(h = n.context).appId` | productId |
| `s` | `h.versionKey` | `"d44593ca"` |
| `O` | `h.sdkVersion` | `"2.0.13_yanzhengma"` |

⚠️ 文件第 44 行的 `v` 是 core-js 的 typeof shim，第 141 行的 `G` 是 SDK 工厂函数，**都不是** send 里调用的对象。

---

## 2. `n: G()` —— 纯随机 nonce

```js
// ir_deobf.js:184
function G() {
  return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, function (n) {
    var t = 16 * Math.random() | 0;
    return ("x" === n ? t : 3 & t | 8).toString(16);
  });
}
```

- 格式为 RFC4122 UUID v4：`8-4-4-4-12`，第 13 位固定 `4`，第 17 位为 `8/9/a/b`；
- 熵源只有 `Math.random()`；
- 每次 `send()` 都会重新生成；失败分支（case 5）也会再生成一次；
- 不采集任何环境信息，仅作请求级随机数/防重放。

> 注意：`context.nonce`（`startCollect` 时生成，`ir_deobf.js:1769`）同样调用 `G()`，但那是另一份 UUID，作为字段 5 / 3007 进入 `d`。

---

## 3. `d: v()` —— 指纹数据加密包

### 3.1 输入来源（case 0–2）

```js
t = await n.collectSource;        // Kr(), ir_deobf.js:1487（75 项）
o = (await Promise.all([Vr(n.context, e), Wr(n.listener)]))[0]; // Vr, 1499（14 项）
f = ...[1];                       // Wr, 1511（13 项）
v = function () {                 // case 2，ir_deobf.js:3331
  return inner( flatten( shuffle( t.concat(o, f) ) ) );
};
d = v();                          // case 3，ir_deobf.js:3387
```

补充：
- `t` 的采集耗时由构造期的 `startCollect()` / `endCollect()` 计时，写入字段 515/516；
- `t.concat(o, f)` 的元素是**条目数组**，先用 `d()` 展平一层，再对**条目**做 Fisher–Yates 洗牌（非逐字节洗牌），所以字段顺序每次不同，但每条自带 `ID + 长度`，服务端仍可按顺序解析；
- 每次 `v()` 调用都会重新洗牌 + 重新取随机 IV，因此同一环境两次抓到的 `d` 不同。

### 3.2 条目编码格式

`L()`（`ir_deobf.js:505`）把每个采集结果编码为：

```
[字段 ID 2 字节][值长度 2 字节][值字节]
```

值编码器（对应 `Kr` 里 5 种包装函数）：

| 包装 | 名称 | 编码规则 |
|---|---|---|
| `$` / `nn` | 布尔/状态 | 成功时 `true→1`、`false→2`，占 w 字节 |
| `tn` / `rn` | 数字 | 32 位大端取低 w 字节 |
| `un` / `en` | 字符串 | UTF-8 编码后截断到 w 字节 |
| `cn` / `on` | 数字数组 | 每个元素按配置宽度编码后拼接 |
| `fn` / `yn` | hex 字符串 | 十六进制转字节后截断到 w 字节 |

采集器返回 `[status, value]`：`status === 0` 表示成功（编码 value）；`-101` 为异常、`-102` 为超时（默认 400ms），此时把错误码编码进值字段。

### 3.3 加密算法（`ir_deobf.js:3331–3373`）

| 步骤 | 细节 |
|---|---|
| 1. UTF-8 编码 | `N()` 把平铺字节数组转 int8 数组 |
| 2. CRC32 | 标准查表 CRC-32（256 项表），结果转 8 字符 hex，再转 8 个 ASCII 字节追加到明文尾部 |
| 3. 填充 | 补 `0x00` 到 64/128 整数块；块尾部 4 字节大端写原始长度 |
| 4. 密钥 | 静态串 `"fd6a43ae25f74398b61c03c83be37449"`（32 字节 ASCII）重复到 64B，与 4 字节随机数重复 64B 后异或；随机 4 字节同时作为 IV |
| 5. 分组加密 | 每 64B 块：4 轮 opcode `"037606da0296055c"`（V/H/x/W 四种字节运算，操作数 0x76 / 0xDA / 0x96 / 0x5C）→ 与 64B key 异或 → 与上一块相加 → 与上一块异或 → SBOX（256 字节置换表）连续两轮 |
| 6. 输出布局 | `IV(4B)` + 密文块，块写入偏移 `4 + i*64` |
| 7. 编码 | 自定义 base64：字母表 `MB.CfHUzEeJpsuGkgNwhqiSaI4Fd9L6jYKZAxn1/Vml0c5rbXRP+8tD3QTO2vWyo`，填充符 `7` |

产物即 `d` 字符串。

### 3.4 失败兜底（case 5，`ir_deobf.js:3394`）

```js
case 5:
  return m.sent(), [2, [M(N(E({
    p: a, v: O, vk: s, n: G(), d: v()
  })), "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".split(""), "="), false]];
```

- 重新生成 `n` 与 `d`（新洗牌、新 IV）；
- 把整个对象 `JSON.stringify → UTF-8 → 标准 base64url`，作为本地 token 返回，**不上送**；
- `getToken()`（`ir_deobf.js:3407`）据布尔值返回 `{code: 200, token}` 或 `{code: 201, token}`。

---

## 4. 采集清单（75 + 14 + 13 = 102 个字段）

### 4.1 `Kr()` 通用指纹（75 项，`ir_deobf.js:1487`）

#### A. UA / 浏览器 / 内核（16 项）

| ID | 函数 | 采集内容 | 编码 |
|---|---|---|---|
| 200 | `getUserAgent` | `navigator.userAgent` | 字符串 |
| 233 | `getAppVersion` | `navigator.appVersion` | 字符串 |
| 213 | `getPlatform` | `navigator.platform` | 字符串 |
| 201 | `getLanguage` | `navigator.language` | 字符串 |
| 234 | `getLanguages` | `navigator.languages` | 字符串 |
| 255 | `getCharacterSet` | `document.characterSet` | 字符串 |
| 238 | `getOSCpu` | `navigator.oscpu / cpuClass` | 字符串 |
| 284 | `getUserAgentData` | UA-CH 高熵值：architecture/bitness/model/platformVersion/fullVersionList | 字符串 |
| 254 | `getBrowserName` | Chrome/Firefox/Safari/Edge/Brave/360/搜狗/猎豹/UC/QQ/微信/百度/夸克等 | 数字 |
| 253 | `getBrowserVersion` | 固定 `"0.0.0.0"` | 字符串 |
| 261 | `getKernelName` | WebKit/Blink/Gecko/Trident/X5 | 数字 |
| 262 | `getKernelVersion` | 固定 `"0.0.0.0"` | 字符串 |
| 239 | `getDocumentMode` | `document.documentMode / compatMode` | 字符串 |
| 225 | `getWebType` | 移动 / 桌面 / 未知 | 数字 |
| 214 | `getDoNotTrack` | DNT 状态 | 字符串 |
| 280 | `getEvalLength` | `eval.toString().length` | 数字 |

#### B. 屏幕 / 硬件（13 项）

| ID | 函数 | 采集内容 | 编码 |
|---|---|---|---|
| 242 | `getScreentResolution` | 屏幕分辨率四元组 | 数字数组 |
| 267 | `getPixelDepth` | `screen.pixelDepth` | 数字 |
| 202 | `getColorDepth` | `screen.colorDepth` | 数字 |
| 203 | `getDevicePixelRatio` | `devicePixelRatio` | 数字 |
| 206 | `getTimezoneOffset` | 时区偏移 | 数字 |
| 508 | `getScreenPosition` | `screen.availLeft/availTop` | 数字数组 |
| 713 | `getClientSize` | `innerWidth/innerHeight` | 数字数组 |
| 243 | `getHardwareConcurrency` | CPU 核心数 | 数字 |
| 258 | `getDeviceMemory` | `navigator.deviceMemory` | 数字 |
| 260 | `getJsHeapSizeLimit` | `performance.memory.jsHeapSizeLimit` | 数字 |
| 913 | `getArchitecture` | Float32Array 探测 CPU 字节序/架构 | 数字 |
| 502 | `getBattery` | 电量、充电状态、充电/放电时间 | 数字数组 |

#### C. 存储 / 能力（15 项）

| ID | 函数 | 采集内容 | 编码 |
|---|---|---|---|
| 207 | `getSupportSessionStorage` | sessionStorage 可用性 | 布尔 |
| 208 | `getSupportLocalStorage` | localStorage 可用性 | 布尔 |
| 209 | `getSupportIndexedDB` | indexedDB 可用性 | 布尔 |
| 210 | `getSupportAddBehavior` | 老 IE `addBehavior` | 布尔 |
| 211 | `getSupportOpenDatabase` | `openDatabase` | 布尔 |
| 223 | `getSupportTouch` | 触屏支持 | 布尔 |
| 228 | `getSupportCookie` | cookie 可用性 | 布尔 |
| 229 | `getSupportJava` | `javaEnabled()` | 布尔 |
| 506 | `getIncognito` | 无痕/隐私模式探测 | 布尔 |
| 912 | `getStorageEstimateQuota` | `storage.estimate()` 配额 | 数字 |
| 250 | `getApplePaySession` | 固定 `false` | 布尔 |
| 251 | `getApplePCM` | `attributionSourceId` | 数字 |
| 279 | `getTextSetting` | CSS 文本能力（zoom/text-rendering 等） | 字符串 |
| 283 | `getSystemPlugins` | `navigator.plugins` 插件列表 | 字符串 |
| 911 | `getPdfViewerEnabled` | PDF 查看器 | 布尔 |

#### D. 高熵指纹（11 项）

| ID | 函数 | 采集内容 | 编码 |
|---|---|---|---|
| 216 | `getCanvasInfo` | Canvas 绘图 + `toDataURL` 哈希（含 emoji/圆弧） | 16 进制 |
| 217 | `getWebGLHash` | WebGL 着色器渲染 + 扩展/参数 + `toDataURL` 哈希 | 16 进制 |
| 901 | `getWebGLRenderer` | `WEBGL_debug_renderer_info` 真实显卡厂商/型号 | 字符串 |
| 902 | `getAudioHash` | OfflineAudioContext 渲染音频指纹 | 16 进制 |
| 252 | `getAudioParams` | AudioContext 采样率/声道等参数 | 字符串 |
| 273 | `getSpeechSynthesisHash` | 语音合成 voices 列表哈希 | 16 进制 |
| 904 | `getMathHash` | 三角函数/对数等计算结果指纹 | 16 进制 |
| 263 | `getMatchMedia` | 暗色模式、色域、对比度、单调色等 8 项 | 数字数组 |
| 900 | `getMainFunctionHash` | 整个指纹 API 对象 `toString()` 的 murmur3（检测 hook） | 16 进制 |
| 265 | `getMediaDevices` | 摄像头/麦克风设备列表（授权后） | 字符串 |
| 914 | `getPerformance` | `performance.now()` 计时抖动 | 字符串 |

#### E. 环境 / 反自动化（15 项）

| ID | 函数 | 采集内容 | 编码 |
|---|---|---|---|
| 218 | `getAdBlock` | 广告拦截探测 | 布尔 |
| 501 | `getBotTools` | headless/phantom/selenium/nightmare/slimerjs/zombie/splash/CefSharp 等 13 种自动化工具识别 | 数字 |
| 503 | `getDefenderPlugins` | 8 项防御标记：`la2*` 原型链、`data-cbscriptallow`、plugins native 校验、toDataURL 被改写等 | 字符串 |
| 505 | `getDevtools` | Firebug/eruda/VConsole + 窗口尺寸差 | 字符串 |
| 500 | `getApiTemps` | 20 项 native API 篡改检测（toDataURL/getImageData/getChannelData/createAnalyser/getExtension/getParameter/bufferData/createDataChannel/createOffer/offsetWidth 等） | 字符串 |
| 509 | `getWindowString` | `window.toString()` | 字符串 |
| 511 | `getMediaKeys` | 固定 `""` | 字符串 |
| 512 | `getAutoInput` | 固定 `false` | 布尔 |
| 800 | `getCheckKeyA` | 固定 `"5bf1626b"` | 字符串 |
| 801 | `getCheckKeyB` | 固定 `""` | 字符串 |
| 802 | `getCheckKeyC` | 固定 `"e5cd4de6"` | 字符串 |
| 803 | `getCheckKeyD` | 固定 `"a4c622e1"` | 字符串 |
| 804 | `getCheckKeyE` | 固定 `"89e7c489"` | 字符串 |
| 922 | `getRealIntranetClientIP` | 固定 `""` | 字符串 |
| 257 | `getCientMacAddress` | 固定 `""` | 字符串 |

#### F. 页面 / 网络（5 项）

| ID | 函数 | 采集内容 | 编码 |
|---|---|---|---|
| 510 | `getClientIP` | WebRTC `stun:stun.l.google.com:19302` 候选 IP（`eu`） | 字符串 |
| 700 | `getCurrentUrl` | `location.href` | 字符串 |
| 963 | `getReferrer` | `document.referrer` | 字符串 |
| 964 | `getHistoryLength` | `history.length` | 数字 |
| 513 | `getTitle` | `document.title` | 字符串 |

### 4.2 `Vr()` 上下文字段（14 项，`ir_deobf.js:1499`）

| ID | 内容 | 说明 |
|---|---|---|
| 2 | `appId` | `productId` |
| 3 | `trackId` | 缓存中的 `tid` |
| 4 | `sdkVersion` | `"2.0.13_yanzhengma"` |
| 5 | `nonce` | `context.nonce`（`startCollect` 时的 UUID） |
| 6 | `timestamp` | `Date.now()` 字符串 |
| 121 | `accessInfo` | `"init:1-gts:1"` |
| 278 | 存储估算 | `storage.estimate()` 剩余空间 KB |
| 515 | `collectDuration` | 本次采集耗时 |
| 516 | `visitDuration` | 距上次访问时长 |
| 910 | 第二 IP | WebRTC 候选中的第二个地址（`uu`，通常内网） |
| 971 | `encDeviceStatus` | 固定 200 |
| 972 | `onlineTimes` | 在线秒数 |
| 3006 | `encDeviceId` | 加密设备 ID（缓存 `edd`） |
| 3007 | `sessionId` | 同 `nonce` |

### 4.3 `Wr()` 行为计数（13 项，`ir_deobf.js:1511`）

| ID | 内容 |
|---|---|
| 110 | `moveCount`（mousemove/touchmove/pointermove/mspointermove） |
| 111 | `clickCount` |
| 112 | `downCount`（mousedown/touchstart/pointerdown/mspointerdown） |
| 113 | `upCount`（mouseup/touchend/pointerup/mspointerup） |
| 114 | `motionCount` |
| 115 | `orientationCount` |
| 116 | `keypressCount` |
| 117 | `focusCount` |
| 118 | `blurCount` |
| 119 | `scrollCount` |
| 120 | `popstateCount` |
| 967 | `trustedCount`（`isTrusted === true` 的点击） |
| 968 | `unTrustedCount`（脚本模拟点击） |

---

## 5. 定位与验证方法

1. 找到上报调用点：AST 中 `MemberExpression` 属性名为 `fetcher`、首参为 `"/v4/j/up"` 的 `CallExpression`。
2. 对其所在函数做 `scope.getBinding('G')` / `scope.getBinding('v')`：
   - `G` 的绑定路径是 `FunctionDeclaration`，节点行号 184；
   - `v` 的绑定路径是 `VariableDeclarator`（3314 行的 `var` 列表），随后在 case 2 的 3331 行被赋值为加密函数。
3. 采集清单可自动提取：解析 `Kr` 中 `Promise.all([...])` 的数组元素，
   取 `wrapper(fn, fieldId, width)`，并用 `ou.getXxx = fn` 的赋值反查可读名称。
4. `ou` 映射在 `ir_deobf.js:1631`，函数本体按名称在上文给出。

---

## 6. 要点总结

- `n` = 每次请求新生成的 UUID v4，**不采集环境数据**；
- `d` = 102 个字段的二进制条目流（`ID + 长度 + 值`）→ 条目乱序 → CRC32 + 自定义 64B 分组加密 + 自定义 base64；
- 真正采集的数据集中在 75 项通用指纹（Canvas/WebGL/Audio/Math/UA-CH/插件/反自动化/WebRTC IP 等）、14 项上下文和 13 项行为计数；
- 若要做协议复现，解密/组装 `d` 需要同时实现：条目编码器、洗牌（可固定 `Math.random` 或记录顺序）、CRC32、SBOX 置换、opcode 四轮运算、密钥调度和自定义 base64。

---

## 7. 实测与扣代码

- 生成链代码扣取（`send` / `v` / 编码器 / Kr-Vr-Wr 原始源码）：
  [`browser_test/docs/README_d_generation_code.md`](../browser_test/docs/README_d_generation_code.md)
- 指纹浏览器（Camoufox 152 / Firefox）真实采集 + `d` 解密结果：
  [`browser_test/docs/README_d_real_capture.md`](../browser_test/docs/README_d_real_capture.md)
- 可运行工程：`browser_test/`（`scripts/` 构建与解密、`harness/` 插桩 SDK、`data/` 字段映射、`captures/` 抓包、`docs/` 报告，见其 `README.md`）。
