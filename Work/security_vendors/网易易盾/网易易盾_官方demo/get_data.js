/**
 * ============================================================================
 * 网易易盾 NECaptcha 2.28.5 —— /api/v3/check 的 data 参数纯算（滑块 jigsaw）
 * ============================================================================
 *
 * 来源：网易易盾ast解混淆/3_core-optimi.js
 *   module 36 onMouseUp（行 3763-3782）：滑块拖拽结束 → 构造 data
 *
 *   "data": JSON.stringify({
 *     "d":   aes(sample(traceData, 50).join(":")),
 *     "m":   "",
 *     "p":   aes(xorEncode(token, parseInt($jigsaw.style.left,10) / width * 100 + "")),
 *     "f":   aes(xorEncode(token, extractTraceFeatures(unique2DArray(atomTraceData,2)).join(","))),
 *     "ext": aes(xorEncode(token, mouseDownCounts + "," + traceData.length))
 *   })
 *
 * 对应 check 请求参数 type=2（CAPTCHA_TYPE.JIGSAW）。
 *
 * ⚠ 别和文件里另外 4 个 data 生成处混淆（它们的 d 恒为 ""，且没有 f 字段）：
 *     行 3211  module 34  AVOID(6)          d:"" m p ext
 *     行 3406  module 35  INTELLISENSE(5)   d:"" m p ext
 *     行 3974  module 37  POINT(3)          d:"" m p ext
 *     行 4443  module 39  SMS(4)            d:"" m p ext
 *   只有本文件对应的 module 36 是 5 字段 d/m/p/f/ext。
 *
 * 轨迹数据的产生（同文件 3741-3744 行 onMouseMove）：
 *   point        = [max(0,round(dragX)), round(clientY-startY), now()-beginTime, isTrusted?1:0]
 *   atomTraceData.push(point)                      // 4 元原始点
 *   traceData.push(xorEncode(token, point + ""))   // "x,y,t,flag" 异或编码后的字符串
 *   两者同源同序；f 字段先按时间戳（下标 2）对 atomTraceData 去重。
 *
 * 依赖：同目录 get_cb_pure.js 的 aes / base64 / stringToBytes / xors
 *   （aes 与 base64 的字节级实现已在 get_cb_pure.js 中经 1209 项差分验证）
 *   本文件补扣：module 3 sample/unique2DArray、module 10 xorEncode/xorDecode、
 *              module 56 extractTraceFeatures（47 维轨迹特征）
 *
 * 使用：
 *   var data = buildCheckData({
 *     token: "9fd36eb7cd3d47f0b9886f35e26b5ff7",
 *     atomTraceData: [[4,1,32,1],[10,2,48,1], ...],
 *     left: 156,          // $jigsaw.style.left（px）
 *     width: 320,         // 容器 offsetWidth
 *     mouseDownCounts: 1
 *   });
 *   JSON.stringify(data)  → 填进 check 请求的 data 参数
 *
 * 验证：同目录 verify_data_equiv.js 与 3_core-optimi.js 原始模块同种子差分。
 * ============================================================================
 */

// ====================== 公共加密（来自 get_cb_pure.js） ======================
var _path = require("path");
var _core = require(_path.join(process.env.YIDUN_BASE_DIR || process.cwd(), "网易易盾ast解混淆", "core-optimi", "get_cb_pure.js"));

var aesEncrypt = _core.aesEncrypt;
var stringToBytes = _core.stringToBytes;
var base64Encode = _core.base64Encode;
var base64Decode = _core.base64Decode;
var bytesToString = _core.bytesToString;
var xors = _core.xors;

// 现代浏览器 SAMPLE_NUM = 50（module 5：msie() < 8 ? 30 : 50）
var SAMPLE_NUM = 50;

// ===================== module 3 补扣：sample / unique2DArray =====================
// 等间隔采样到最多 num 个元素（原码 _0x148293.sample）
function sample(arr, num) {
  var len = arr.length;
  if (len <= num) return arr;
  var out = [];
  var j = 0;
  for (var i = 0; i < len; i++) {
    if (i >= j * (len - 1) / (num - 1)) {
      out.push(arr[i]);
      j += 1;
    }
  }
  return out;
}

// 二维数组按某列去重，保留首次出现（原码 _0x148293.unique2DArray）
function unique2DArray(arr, idx) {
  idx = arguments.length > 1 && void 0 !== arguments[1] ? arguments[1] : 0;
  if (!Array.isArray(arr)) return arr;
  var seen = {};
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var key = arr[i][idx];
    if (key === null || key === undefined || seen[key]) continue;
    seen[key] = true;
    out.push(arr[i]);
  }
  return out;
}

// ==================== module 10 补扣：xorEncode / xorDecode ====================
// 文本字节与 token 字节循环异或后做公共字母表 base64（原码 _0x3855dc）
function xorEncode(token, text) {
  var textBytes = stringToBytes(text);
  var tokenBytes = stringToBytes(token);
  return base64Encode(xors(textBytes, tokenBytes));
}

// 逆运算（原码 _0x235465）
function xorDecode(token, encoded) {
  var data = base64Decode(encoded);
  var tokenBytes = stringToBytes(token);
  return bytesToString(xors(data, tokenBytes));
}

// ============ module 56 补扣：extractTraceFeatures（47 维轨迹特征） ============
// 逐行对应源文件 5734-5935 行

function arrayCopy(arr) {
  if (Array.isArray(arr)) {
    var out = [];
    for (var i = 0; i < arr.length; i++) out[i] = arr[i];
    return out;
  }
  return Array.from(arr);
}

// 去重（indexOf 语义，与原码一致）（_0x3ce934）
function uniqueValues(arr) {
  var out = [];
  for (var i = 0, n = arr.length; i < n; i++) {
    if (out.indexOf(arr[i]) === -1) out.push(arr[i]);
  }
  return out;
}

// 均值（_0x3f218a）
function mean(arr) {
  var sum = 0;
  var n = arr.length;
  for (var i = 0; i < n; i++) sum += arr[i];
  return sum / n;
}

// 总体标准差（除以 n）（_0x25dcad）
function std(arr) {
  var m = mean(arr);
  var n = arr.length;
  var sq = [];
  for (var i = 0; i < n; i++) sq.push(Math.pow(arr[i] - m, 2));
  var sum = 0;
  for (var j = 0; j < sq.length; j++) {
    if (sq[j]) sum += sq[j];
  }
  return Math.sqrt(sum / n);
}

// 保留 4 位小数后转数字（_0x294ca4）
function round4(x) {
  return parseFloat(x.toFixed(4));
}

// 百分位（线性插值，会原地排序数组！）（_0x2989d7）
function percentile(arr, p) {
  var sorted = arr.sort(function (a, b) {
    return a - b;
  });
  if (p <= 0) return sorted[0];
  if (p >= 100) return sorted[sorted.length - 1];
  var idx = Math.floor((sorted.length - 1) * (p / 100));
  var lo = sorted[idx];
  var hi = sorted[idx + 1];
  return lo + (hi - lo) * ((sorted.length - 1) * (p / 100) - idx);
}

// 相邻差分比：value 的差分 / base 的差分（_0x5bf768）
function diffRatio(base, value) {
  var db = [];
  var dv = [];
  for (var i = 0; i < base.length - 1; i++) {
    db.push(base[i + 1] - base[i]);
    dv.push(value[i + 1] - value[i]);
  }
  var out = [];
  for (var j = 0; j < dv.length; j++) out.push(dv[j] / db[j]);
  return out;
}

// 一组数组的 7 维统计：min, max, mean, std, unique数, p25, p75
function stats7(arr) {
  return [
    round4(Math.min.apply(Math, arrayCopy(arr))),
    round4(Math.max.apply(Math, arrayCopy(arr))),
    round4(mean(arr)),
    round4(std(arr)),
    uniqueValues(arr).length,
    round4(percentile(arr, 25)),
    round4(percentile(arr, 75))
  ];
}

/**
 * 47 维轨迹特征（原码 module 56 exports = _0x6e07ce）
 * 输入：点数组 [[x, y, t], ...]（t 在 index 2）
 * 输出：47 个数字
 *
 *   0  unique(xs).length        1  unique(ys).length
 *   2  mean(ys)                 3  std(ys)          4  xs.length
 *   5~11   vx（Δx/Δt）          7 维统计
 *   12~18  vy（Δy/Δt）          7 维
 *   19~25  speed（Δdist/Δt）    7 维
 *   26~32  ax（Δvx/Δt）         7 维
 *   33~39  ay（Δvy/Δt）         7 维
 *   40~46  asp（Δspeed/Δt）     7 维
 */
function extractTraceFeatures(points) {
  if (!Array.isArray(points) || points.length <= 2) return [];
  var xs = [];
  var ys = [];
  var ts = [];
  for (var i = 0; i < points.length; i++) {
    xs.push(points[i][0]);
    ys.push(points[i][1]);
    ts.push(points[i][2]);
  }
  // 速度
  var vx = diffRatio(ts, xs);
  var vy = diffRatio(ts, ys);
  // 合速度 = Δ(每点到原点的距离)/Δt
  var dist = [];
  for (var k = 0; k < xs.length; k++) {
    dist.push(Math.sqrt(Math.pow(xs[k], 2) + Math.pow(ys[k], 2)));
  }
  var speed = diffRatio(ts, dist);
  // 加速度 / 加加速度
  var t2 = ts.slice(0, -1);
  var ax = diffRatio(t2, vx);
  var ay = diffRatio(t2, vy);
  var asp = diffRatio(t2, speed);

  var out = [];
  out.push(uniqueValues(xs).length);
  out.push(uniqueValues(ys).length);
  out.push(round4(mean(ys)));
  out.push(round4(std(ys)));
  out.push(xs.length);
  return out.concat(stats7(vx), stats7(vy), stats7(speed), stats7(ax), stats7(ay), stats7(asp));
}

// ==================== data 组装（module 36 onMouseUp） ====================
/**
 * 生成 /api/v3/check 的 data 对象（滑块 jigsaw，type=2）
 *
 * @param {Object} options
 *   - token            {string}  get 接口返回的 token
 *   - atomTraceData    {Array}   [[x,y,dt,isTrusted], ...] 鼠标轨迹原始点
 *   - traceData        {Array}   [可选] 已 xorEncode 的轨迹字符串；不给则由 atomTraceData 生成
 *   - left             {number}  滑块最终 left（px，即 $jigsaw.style.left）
 *   - width            {number}  容器 offsetWidth
 *   - mouseDownCounts  {number}  mousedown 次数
 *   - sampleNum        {number}  [可选] 默认 50（SAMPLE_NUM）
 *
 * 注意求值顺序与原码一致：p → d → f → ext（aes 每次调用消耗 4 字节随机数，
 * 顺序影响密文中的随机前缀，但每个字段独立可解）。
 */
function buildCheckData(options) {
  var token = options.token;
  var atomTraceData = options.atomTraceData || [];
  var sampleNum = options.sampleNum || SAMPLE_NUM;
  var mouseDownCounts = options.mouseDownCounts || 0;

  // traceData：每个点转 "x,y,t,flag" 再与 token 异或编码
  var traceData = options.traceData;
  if (!traceData) {
    traceData = [];
    for (var i = 0; i < atomTraceData.length; i++) {
      traceData.push(xorEncode(token, atomTraceData[i] + ""));
    }
  }

  // p：滑块位移百分比（原码 parseInt(style.left, 10) / width * 100 + ""）
  var percent = parseInt(options.left, 10) / options.width * 100 + "";
  var p = aesEncrypt(xorEncode(token, percent));

  // d：轨迹采样后整体加密
  var d = aesEncrypt(sample(traceData, sampleNum).join(":"));

  // f：按时间戳去重 → 47 维特征 → 与 token 异或后加密
  var features = extractTraceFeatures(unique2DArray(atomTraceData, 2));
  var f = aesEncrypt(xorEncode(token, features.join(",")));

  // ext：按下次数,轨迹长度
  var ext = aesEncrypt(xorEncode(token, mouseDownCounts + "," + traceData.length));

  // 字段顺序与原码 JSON.stringify 一致
  var data = {};
  data["d"] = d;
  data["m"] = "";
  data["p"] = p;
  data["f"] = f;
  data["ext"] = ext;
  return data;
}

// ================================== 导出 ==================================
var api = {
  getData: getData,
  buildCheckData: buildCheckData,
  xorEncode: xorEncode,
  xorDecode: xorDecode,
  sample: sample,
  unique2DArray: unique2DArray,
  extractTraceFeatures: extractTraceFeatures,
  SAMPLE_NUM: SAMPLE_NUM
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.YidunCheckData = api;

// node get_data.js 直接运行时打印一个构造样例
// if (typeof module !== "undefined" && module.exports && typeof require === "function" && require.main === module) {
//   // 模拟一条真实感轨迹（x 递增、y 抖动、时间递增）
//   var sampleTrace = [];
//   var x = 0;
//   var y = 0;
//   var t = 0;
//   for (var i = 0; i < 80; i++) {
//     x += 2 + (i % 3);
//     y += i % 5 === 0 ? 1 : -1;
//     t += 16 + (i % 4);
//     sampleTrace.push([Math.max(0, x), y, t, 1]);
//   }
//   // console.log("轨迹："+sampleTrace);
//   var demo = buildCheckData({
//     token: "9fd36eb7cd3d47f0b9886f35e26b5ff7",
//     atomTraceData: sampleTrace,
//     left: 156,
//     width: 320,
//     mouseDownCounts: 1
//   });
//   console.log(JSON.stringify(demo));
//   console.log("[d 长度]", demo.d.length, "[f 长度]", demo.f.length, "[p 长度]", demo.p.length, "[ext 长度]", demo.ext.length);
// }

function getData(token, trace, left) {
  return buildCheckData({
    token: token,
    atomTraceData: trace,
    // left = 滑块最终 left（px），来自识别出的缺口距离 x；不传时退回样例值 156
    left: left == null ? 156 : left,
    width: 320,
    mouseDownCounts: 1
  });
}

// token = "9fd36eb7cd3d47f0b9886f35e26b5ff7"
// trace = [[4, 0, 199, 1], [4, 0, 250, 1], [5, 1, 321, 1], [6, 1, 399, 1], [6, 2, 470, 1], [7, 2, 545, 1], [8, 3, 606, 1], [9, 3, 662, 1], [9, 4, 736, 1], [10, 4, 786, 1], [11, 5, 857, 1], [11, 5, 930, 1], [12, 5, 1008, 1], [13, 6, 1065, 1], [14, 6, 1124, 1], [14, 6, 1196, 1], [15, 6, 1251, 1], [16, 6, 1322, 1], [17, 6, 1393, 1], [17, 6, 1462, 1], [18, 7, 1540, 1], [19, 7, 1608, 1], [19, 7, 1688, 1], [20, 6, 1750, 1], [21, 6, 1811, 1], [22, 6, 1865, 1], [22, 6, 1922, 1], [23, 6, 1981, 1], [24, 6, 2049, 1], [25, 6, 2116, 1], [25, 5, 2177, 1], [26, 5, 2253, 1], [27, 5, 2326, 1], [28, 5, 2382, 1], [28, 4, 2438, 1], [29, 4, 2499, 1], [30, 4, 2563, 1], [30, 3, 2635, 1], [31, 3, 2704, 1], [32, 3, 2761, 1], [33, 2, 2836, 1], [33, 2, 2903, 1], [34, 2, 2960, 1], [35, 1, 3037, 1], [36, 1, 3105, 1], [36, 1, 3160, 1], [37, 1, 3240, 1], [38, 0, 3304, 1], [38, 0, 3376, 1], [39, 0, 3444, 1], [40, 0, 3497, 1], [41, 0, 3555, 1], [41, 0, 3628, 1], [42, 0, 3708, 1], [43, 0, 3760, 1], [44, 0, 3814, 1], [44, 0, 3866, 1], [45, 0, 3919, 1], [46, 0, 3980, 1], [46, 0, 4035, 1], [47, 0, 4088, 1], [48, 0, 4151, 1], [49, 0, 4213, 1], [49, 0, 4273, 1], [50, 0, 4352, 1], [51, 1, 4414, 1], [52, 2, 4468, 1]]
// console.log(getData(token, trace));
