# 网易易盾 NECaptcha 2.28.5 逆向总结（cb / check-data / 浏览器指纹）

> 目标：`https://dun.163.com/trial/jigsaw` 官方 demo，滑动拼图（JIGSAW，type=2）
> 源码：`网易易盾ast解混淆/3_core-optimi.js`（8014 行，webpack 打包，`window.NECaptcha`）
> 日期：2026-11-19 ~ 2026-11-22

---

## 一、cb 参数纯算

### 1.1 入口

| 位置 | 内容 |
|---|---|
| `3_core-optimi.js:7567` | `_0x62692()` —— get/check 请求的 `cb` 参数 |
| `3_core-optimi.js:108` | module 3 `uuid` |
| `3_core-optimi.js:1011` | module 10 `exports.aes`（`_0x3ebd00`） |
| `3_core-optimi.js:2406` | module 25 `safeGlobal`（仅供 parseInt 取宿主全局） |
| `3_core-optimi.js:2432` | module 26 字节工具（toByte/xor/shift/CRC32/stringToBytes…） |
| `3_core-optimi.js:2554` | module 27 常量（SBOX/ROUND_KEY/SEED_KEY/BASE64） |
| `3_core-optimi.js:5957` | module 58 base64 |

### 1.2 算法链路

```
cb = base64Private( 4随机字节 + 每块64字节密文 )       // 长度固定 92 字符

uuid(32)  // 62字符表 0-9A-Za-z 随机
  → 把 "vfnv46" 覆盖到下标 [1,10,12,13,26,31]
  → 明文末尾追加 CRC32(明文) 的 8 字符 hex（服务端靠它校验合法性）
  → 补 0 填充到 64 字节对齐，末尾 4 字节写原始长度（大端）
  → key = SEED_KEY(16B) 循环扩到 64B ⊕ 4 随机字节循环扩到 64B
  → 每块：roundTransform(块) ⊕ key → +prev → ⊕prev → 双 SBOX 查表 = 新 prev（prev 初值=key）
  → 私有 alphabet base64（__BASE64_ALPHABET__，填充 '7'）
```

轮变换由 `__ROUND_KEY__ = "037606da0296055c"` 驱动：每 4 hex 一条指令（前2位=函数索引 0~6，后2位=参数），依次执行 xor递增/加法递减/加法固定/xor递减。

### 1.3 关键事实

- **cb 不采集任何浏览器信息**。裸 Node（无 window/document/navigator）可直接生成；执行链里唯二的环境访问是 `encodeURIComponent` 和 `parseInt`（后者经 module 25 隐藏 iframe 取干净的内置函数，不读属性）。
- cb 每次调用都不同（uuid + 4 随机字节依赖 `Math.random`），服务端校验密文内嵌 CRC32，而非固定值。
- 坑：`stringToBytes` 的 `%XX` 边界是 `i + 2 < n`（不是 `<=`）；module 10 的 SBOX 查表每次重新 `hexsToBytes`（实现可缓存，结果等价）。

### 1.4 产物与验证

| 文件 | 说明 |
|---|---|
| `网易易盾ast解混淆/get_cb_pure.js` | 扣代码版，自包含，每段标注源码行号 |
| `网易易盾ast解混淆/verify_cb_equiv.js` | 差分验证：原样切 module 3/10/25/26/27/58 拼迷你 webpack，同种子 LCG 打桩 `Math.random` |

**验证结果：1209 项全一致**（uuid 200 + stringToBytes/CRC32 110 + base64 300 + aes 240 + getCb 300 + 工具 59）。

```bash
node 网易易盾ast解混淆/get_cb_pure.js
# [cb]  eqqCTcq3GHDO1Aea.Qt+CBQzFKemJ5+8Rr53Mh1bIDb+tt9bAk9/vhI5.9m45qLNUTm3HIP/oOnqZuVnW.NXOBKOWRx7
# [len] 92
```

---

## 二、check 请求 data 纯算（滑块 jigsaw）

### 2.1 先分清 5 个 data 生成处

check 抓包 data 为 **5 字段 `d/m/p/f/ext`**（d 有值、m 为空），唯一匹配的是 **module 36 滑块 jigsaw**：

| 行号 | 模块 | 类型 | 字段结构 |
|---|---|---|---|
| 3211 | module 34 | AVOID(6) 躲球 | `d:"" m p ext` |
| 3406 | module 35 | INTELLISENSE(5) 点选交换 | `d:"" m p ext` |
| **3773** | **module 36** | **JIGSAW(2) 滑块** | **`d m:"" p f ext`** |
| 3974 | module 37 | POINT(3) 点选 | `d:"" m p ext` |
| 4443 | module 39 | SMS(4) 短信 | `d:"" m p ext` |

判据：`CAPTCHA_TYPE.JIGSAW = 2`（module 5 枚举）；check 抓包 `type=2` 且 data 实测 `d=860 / m="" / p=92 / f=520 / ext=92`。

### 2.2 算法（module 36 `onMouseUp`，3763-3782 行）

```js
p   = aes(xorEncode(token, parseInt(left,10) / width * 100 + ""))    // 位移百分比
d   = aes(sample(traceData, 50).join(":"))                           // 轨迹采样
f   = aes(xorEncode(token, extractTraceFeatures(
              unique2DArray(atomTraceData, 2)).join(",")))          // 47 维特征
ext = aes(xorEncode(token, mouseDownCounts + "," + traceData.length))
m   = ""
```

**求值顺序 p → d → f → ext**（aes 每次消耗 4 字节随机数，与原码一致）。

轨迹数据产生（onMouseMove，3741-3744）：

```js
atomTraceData[i] = [max(0,round(dragX)), round(clientY-startY), elapsed, isTrusted?1:0]
traceData[i]     = xorEncode(token, atomTraceData[i] + "")   // "x,y,t,flag"
```

两者同源同序；f 计算前先按**时间戳（下标 2）**对 atomTraceData 去重。

### 2.3 47 维轨迹特征（module 56，5734-5935 行）

```
[0] unique(xs).length     [1] unique(ys).length
[2] mean(ys)              [3] std(ys)（总体标准差/除以n）
[4] xs.length
[5..11]   vx（Δx/Δt）         min,max,mean,std,unique数,p25,p75
[12..18]  vy（Δy/Δt）         同上
[19..25]  speed（Δdist/Δt）   同上
[26..32]  ax（Δvx/Δt）        同上
[33..39]  ay（Δvy/Δt）        同上
[40..46]  asp（Δspeed/Δt）    同上
```

- 统计值全部 `parseFloat(x.toFixed(4))`；计数类不取整。
- 分位数用线性插值，且**原地排序**数组。
- 速度为 `Δ位移 / Δ时间`，时间差分 0 会产生 Infinity/NaN（保留原码行为）。

### 2.4 产物与验证

| 文件 | 说明 |
|---|---|
| `网易易盾_官方demo/get_data.js` | `buildCheckData({token, atomTraceData, left, width, mouseDownCounts})` |
| `网易易盾ast解混淆/verify_data_equiv.js` | 原样切 module 3/10/25/26/27/56/58 做差分 |

**验证结果：730 项全一致**（xorEncode 200 + xorDecode 100 + sample 100 + unique2DArray 50 + extractTraceFeatures 80 + buildCheckData 200）。依赖 `get_cb_pure.js` 的 aes/base64（建议把两个文件放同目录，get_data.js 已按相对路径引用）。

结构对照：生成的 `p`/`ext` 固定 92 字符，与抓包一致；`d`/`f` 长度随轨迹点数和特征数值位数变化（抓包 d=860/f=520）。

---

## 三、浏览器指纹（fp / dt / irToken）

### 3.1 指纹浏览器实测（Camoufox / Win10 / Firefox 152）

| 参数 | 实测值（节选） | 来源 |
|---|---|---|
| `fp` | `mbshhSlnnep...L3DRJ0bDC:1795348324907`（168 字符 + 时间戳） | `window.gdxidpyhxde` = cookie `gdxidpyhxdE` |
| `dt` | `VpGYgl0pklxFR1AFAUeICRUbQJvUfkQ9`（32 字符） | `localStorage.ujg3ps2znyw` |
| `irToken` | `9ca17ae2e6fecda16ae2e6eeb5cb528` | ir-sdk（`ir.2.0.13.min.js`）独立生成，后台 `/v4/j/c`、`/v4/j/up` 上报 |
| `cb` | 92 字符 | 纯随机，**无指纹** |
| `bf` | `0` | 反自动化检测结果（module 43） |

页面内验证：cookie `gdxidpyhxdE`、`window.gdxidpyhxde`、`localStorage.ujg3ps2znyw` 与请求参数逐字节一致；fp 时间戳 = 当前时间 + 900000（15 分钟有效）。

### 3.2 `fp` 的生成（module 59，`_0x28c2a9`，6635-6757 行）

```
明文 = {'v':'v1.1','fp':'<主组哈希>,<次组哈希>','u':'<3随机><now+900000><3随机>','h':'<location.host>'}
       （异常时追加 ec/em/icp）
加密 = module 59 的另一套魔改 AES（64B 块 + CRC32 + 长度填充 + 4 随机字节头）
       独立 SBOX `_0x5d3a89`；轮变换=加法(prev)→xor(prev)→双SBOX
       自定义 base64 字母表（含反斜杠），填充符 'F'
输出 = 密文 + ":" + 过期时间戳
存储 = cookie gdxidpyhxdE（30 天）+ window.gdxidpyhxde；每 840 秒重算
```

### 3.3 指纹采集清单（module 59，`_0x6ce9ea.get()`，6184-6363 行）

两组数据各自 `###` 拼接 → **MurmurHash3**（`_0x354f80`，输出"哈希+2个统计数字"串）→ 两组 join(",")。

**主组**（`_0x6f820c`）：

1. `sessionStorage` / `localStorage` / `indexedDB` 可用性
2. `typeof document.body.addBehavior`、`typeof window.openDatabase`、`navigator.cpuClass`（IE 特征）
3. `navigator.platform`
4. **Canvas 2D 指纹**：`70px Arial` 画矩形 + 特定字符串 → `toDataURL()`
5. ~~WebGL 指纹~~（扩展列表 + 三角形渲染）——本路径 `b:false` 关闭
6. **26 个 CSS 系统色**：`getComputedStyle` 取值

**次组**（`_0x1cb4a4`）：

7. ~~130+ 种字体探测~~——本路径 `a:false` 关闭
8. `navigator.userAgent`、`navigator.language`
9. `screen.colorDepth`、`screen.height x screen.width`
10. 时区 `new Date().getTimezoneOffset()`
11. `navigator.doNotTrack`
12. 插件列表（IE ActiveX / `navigator.plugins` 名称+描述+MIME）

### 3.4 反自动化闸门

- module 59 `_0x454662()`（6763 行附近）：检查 window/document/navigator/location/history/screen/parent/top/self/parseFloat/parseInt/encodeURI/eval 是否被篡改，及 `_phantom`/`callPhantom`/`phantom.injectJs`/`context.hashCode`。**命中则不采集**，`fp` 填 `"0000000000"`、`ec=1`。
- module 43 `bf`：检测错误堆栈（phantomjs/selenium/nodejs/couchjs/rhino）、window/document 上的 webdriver 痕迹、`navigator.webdriver` 等，返回 0 / 1001+ / 2001+ / 3001+ / 4001+ / 5001+ / 5002 / 5003。

### 3.5 `dt`

`localStorage.ujg3ps2znyw`（32 字符）。主包只读：module 3 `getDeviceToken()` → module 22 注入请求参数；主包内 `setDeviceToken` 无调用点，写入方在 ir-sdk / 页面其他脚本（不在 `3_core-optimi.js` 内）。

---

## 四、请求字段全景

```
get  : referer zoneId dt irToken id fp https type version dpr dev cb ipv6 runEnv
       group scene lang sdkVersion loadVersion iv user width audio sizeType smsVersion
       token callback
check: referer zoneId dt id token data width type version cb user extraData bf
       runEnv sdkVersion loadVersion iv callback
```

- 算法层：`cb`（纯随机魔改AES）、`data`（轨迹魔改AES + xorEncode）—— 可纯算
- 设备层：`fp`（加密指纹包）、`dt`（设备 token）、`irToken`（ir-sdk 风控 token）、`bf`（反自动化码）
- 服务端风控会把两层关联评分：算法全对但 fp/dt/irToken 缺失或环境不一致时仍可能被拒

---

## 五、文件清单

| 文件 | 作用 |
|---|---|
| `网易易盾ast解混淆/3_core-optimi.js` | 解混淆后的官方 SDK 源码（分析基准） |
| `网易易盾ast解混淆/get_cb_pure.js` | cb 生成纯算（自包含） |
| `网易易盾ast解混淆/verify_cb_equiv.js` | cb 差分验证（1209 项） |
| `网易易盾_官方demo/get_data.js` | check data 生成纯算（滑块 jigsaw） |
| `网易易盾ast解混淆/verify_data_equiv.js` | data 差分验证（730 项） |
| `网易易盾_官方demo/check.py` | check 请求抓包样例 |
| `网易易盾_官方demo/163dun.py` | get 请求抓包样例 |

运行方式：

```bash
node 网易易盾ast解混淆/get_cb_pure.js          # 输出样例 cb
node 网易易盾ast解混淆/verify_cb_equiv.js      # 1209 项差分
node 网易易盾_官方demo/get_data.js             # 输出样例 data
node 网易易盾ast解混淆/verify_data_equiv.js    # 730 项差分
```

---

## 六、后续可做

1. **fp 纯算**：把 module 59 的 `_0x6ce9ea` 采集逻辑 + 魔改 AES 扣成 Node 实现，差分验证（注意 canvas/系统色/插件在 Node 需模拟）。
2. **dt 写入方**：在页面 pre-inject hook `localStorage.setItem`，刷新后定位写入脚本。
3. **irToken / ir-sdk**：分析 `ir.2.0.13.min.js` 的采集与上报协议（难度最高）。
4. **端到端验证**：用真实 get 拿 token，替换纯算的 cb/data 发 check，观察服务端是否接受（需注意请求频率与验证码实际状态）。
