/**
 * get_d.js —— 易盾 ir SDK `/v4/j/up` 的 d 参数生成器（Node / execjs / 浏览器）
 *
 * 数据来源：all_flow.py 中真实 Chrome 138 会话的 d 解密快照（102 字段，CRC 校验通过）。
 * 生成逻辑：与原 SDK 完全一致 —— 条目编码 [id 2B][len 2B][value] -> 洗牌 -> 展平
 *           -> CRC32 -> 64B 分组加密 -> 自定义 base64。
 *
 * 用法：
 *   node:     const { getD, getPayload, getN } = require('./get_d.js')
 *   execjs:   execjs.compile(open('get_d.js', encoding='utf-8').read()).call('getD')
 *             execjs.compile(...).call('getPayload')   // -> {p,v,vk,n,d}
 *
 * 说明：
 *   - 指纹字段固定（同一设备），每次调用只刷新 n / nonce / timestamp 等动态字段；
 *   - d 每次不同（随机 IV + 条目洗牌）；
 *   - 默认 p = "YD00192283058223"（与 all_flow.py 一致），可传参覆盖；
 *   - 第三个参数? 不需要：getPayload(productId, overrides) 可覆盖任意字段，如
 *     getPayload('YD00192283058223', {'200': '...custom UA...', '216': '...'})。
 */
(function (root) {
  'use strict';

  // ============================================================
  // 1. 真实指纹快照（Chrome 138，解密自 all_flow.py 的 d）
  // ============================================================
  var SNAP = {
  "2": "YD00192283058223",
  "3": "3vU8vElO6MJFRhABQAaMSRkML7woY/Pa",
  "4": "2.0.13_yanzhengma",
  "5": "51fc8fdbc79f455dbb1960fc66c9e171",
  "6": "1795875108956",
  "110": 430,
  "111": 1,
  "112": 2,
  "113": 2,
  "114": 0,
  "115": 0,
  "116": 0,
  "117": 1,
  "118": 1,
  "119": 16,
  "120": 0,
  "121": "init:1-gts:1",
  "200": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
  "201": "zh-CN",
  "202": 24,
  "203": 1,
  "206": 20,
  "207": true,
  "208": true,
  "209": true,
  "210": false,
  "211": false,
  "213": "Win32",
  "214": "unknown",
  "216": "5cdd8e6263cd8a944f5623df328f0fc5",
  "217": "a1374108a0bcc1626eeb20c4052da5f1",
  "218": false,
  "223": true,
  "225": 2,
  "228": true,
  "229": false,
  "233": "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
  "234": "zh-CN",
  "238": "",
  "239": "CSS1Compat",
  "242": [
    1680,
    1120,
    1680,
    1072
  ],
  "243": 12,
  "250": false,
  "251": 0,
  "252": "48000,2,1,0,2,explicit,speakers",
  "253": "0.0.0.0",
  "254": 1,
  "255": "UTF-8",
  "257": "",
  "258": 8,
  "260": 4194048,
  "261": 2,
  "262": "0.0.0.0",
  "263": [
    2,
    3,
    0,
    1,
    0,
    2,
    2,
    2
  ],
  "264": 10,
  "265": "",
  "267": 24,
  "273": "00fbfdf1d384fc93e658c32156de2275",
  "278": 828301,
  "279": "22221",
  "280": 33,
  "283": "PDF Viewer_application/pdf,text/pdf,Chrome PDF Viewer_application/pdf,text/pdf,Chromium PDF Viewer_application/pdf,text/pdf,Microsoft Edge PDF Viewer_application/pdf,text/pdf,WebKit built-in PDF_application/pdf,text/pdf",
  "284": "x86,Not)A;Brand_8,Chromium_138,Google Chrome_138,Not)A;Brand_8.0.0.0,Chromium_138.0.7204.184,Google Chrome_138.0.7204.184,false,64,,Windows,19.0.0",
  "500": "-101",
  "501": 0,
  "502": [
    100,
    1,
    0,
    -1
  ],
  "503": "22222222",
  "505": "222",
  "506": true,
  "508": [
    0,
    0
  ],
  "509": "object Window",
  "510": "",
  "511": "",
  "512": false,
  "513": "滑动拼图验证码_拼图验证_图形验证_在线体验_网易智企·易盾",
  "515": 111,
  "516": 0,
  "700": "https://dun.163.com/trial/jigsaw",
  "713": [
    1680,
    985
  ],
  "800": "5bf1626b",
  "801": "",
  "802": "e5cd4de6",
  "803": "a4c622e1",
  "804": "89e7c489",
  "900": "6b87e8f02cd7291a22a5c7ccc5f269c5",
  "901": "Google Inc. (AMD):ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)",
  "902": "012d97c447e3d734b190d1d35b821ff5",
  "904": "f8b5268c48f7c872c34d1d5171ee1f58",
  "910": "",
  "911": true,
  "912": 828301,
  "913": 255,
  "914": "0.09999990463256836,0.10000002384185791",
  "922": "",
  "963": "",
  "964": 2,
  "967": 1,
  "968": 0,
  "971": 200,
  "972": 5,
  "3006": "",
  "3007": "51fc8fdbc79f455dbb1960fc66c9e171"
};

  // 2. 字段编码元信息：id -> [wrapper, width]
  var META = {"2":["un",32],"3":["un",32],"4":["un",20],"5":["un",32],"6":["un",16],"110":["tn",2],"111":["tn",2],"112":["tn",2],"113":["tn",2],"114":["tn",2],"115":["tn",2],"116":["tn",2],"117":["tn",2],"118":["tn",2],"119":["tn",2],"120":["tn",2],"121":["un",32],"200":["un",400],"201":["un",20],"202":["tn",1],"203":["tn",1],"206":["tn",1],"207":["$",1],"208":["$",1],"209":["$",1],"210":["$",1],"211":["$",1],"213":["un",10],"214":["un",15],"216":["fn",16],"217":["fn",16],"218":["$",1],"223":["$",1],"225":["tn",1],"228":["$",1],"229":["$",1],"233":["un",400],"234":["un",64],"238":["un",40],"239":["un",20],"242":["cn",[2,2,2,2]],"243":["tn",1],"250":["$",1],"251":["tn",1],"252":["un",100],"253":["un",30],"254":["tn",1],"255":["un",20],"257":["un",20],"258":["tn",1],"260":["tn",4],"261":["tn",1],"262":["un",30],"263":["cn",[1,1,1,1,1,1,1,1]],"264":["tn",1],"265":["un",400],"267":["tn",1],"273":["fn",16],"278":["tn",4],"279":["un",5],"280":["tn",1],"283":["un",500],"284":["un",400],"500":["un",100],"501":["tn",1],"502":["cn",[1,1,4,4]],"503":["un",32],"505":["un",3],"506":["$",1],"508":["cn",[4,4]],"509":["un",30],"510":["un",15],"511":["un",32],"512":["$",1],"513":["un",100],"515":["tn",4],"516":["tn",4],"700":["un",200],"713":["cn",[4,4]],"800":["un",8],"801":["un",8],"802":["un",8],"803":["un",8],"804":["un",8],"900":["fn",16],"901":["un",200],"902":["fn",16],"904":["fn",16],"910":["un",400],"911":["$",1],"912":["tn",4],"913":["tn",4],"914":["un",100],"922":["un",100],"963":["un",400],"964":["tn",1],"967":["tn",2],"968":["tn",2],"971":["tn",4],"972":["tn",4],"3006":["un",400],"3007":["un",400]};

  var SDK_VERSION = '2.0.13_yanzhengma';
  var VERSION_KEY = 'd44593ca';
  var DEFAULT_PRODUCT_ID = 'YD00192283058223';

  // ============================================================
  // 3. 动态字段刷新（与 SDK 构造期/发送期的行为一致）
  // ============================================================
  function uuidHex() {
    return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (16 * Math.random()) | 0;
      return (c === 'x' ? r : (3 & r) | 8).toString(16);
    });
  }

  function buildFields(productId, overrides) {
    var fields = JSON.parse(JSON.stringify(SNAP));
    var nonce = uuidHex();
    fields[2] = productId;                 // appId
    fields[5] = nonce;                     // context.nonce
    fields[6] = String(Date.now());        // timestamp
    fields[3007] = nonce;                  // sessionId = context.nonce
    fields[515] = 80 + Math.floor(Math.random() * 220); // collectDuration
    fields[516] = 0;                       // visitDuration
    fields[972] = 0;                       // onlineTimes
    if (overrides) {
      for (var k in overrides) {
        if (Object.prototype.hasOwnProperty.call(overrides, k)) fields[k] = overrides[k];
      }
    }
    return fields;
  }

  // ============================================================
  // 4. 字节工具（与 ir_deobf.js 逐字一致）
  // ============================================================
  function Z(n) { return n < -128 ? Z(256 + n) : n > 127 ? Z(n - 256) : n; }
  function w(n, t) { return Z(Z(n) ^ Z(t)); }
  function A(n, t) {
    undefined === n && (n = []), undefined === t && (t = []);
    for (var r = [], i = t.length, u = 0, e = n.length; u < e; u++) r[u] = w(n[u], t[u % i]);
    return r;
  }
  function p(n) {
    var t = [];
    return t[0] = Z(n >>> 24 & 255), t[1] = Z(n >>> 16 & 255), t[2] = Z(n >>> 8 & 255), t[3] = Z(255 & n), t;
  }
  function T(n) {
    n = '' + n;
    for (var t = [], r = 0, i = 0, u = n.length / 2; r < u; r++) {
      var e = parseInt(n.charAt(i++), 16) << 4,
          c = parseInt(n.charAt(i++), 16);
      t[r] = Z(e + c);
    }
    return t;
  }
  function N(n) {
    n = encodeURIComponent(n);
    for (var t = [], r = 0, i = n.length; r < i; r++)
      '%' === n.charAt(r) ? r + 2 < i && t.push(T('' + n.charAt(++r) + n.charAt(++r))[0]) : t.push(Z(n.charCodeAt(r)));
    return t;
  }
  function B(n) { return Z((parseInt((n = '' + n).charAt(0), 16) << 4) + parseInt(n.charAt(1), 16)); }
  function P(n, t, r, i, u) {
    for (var e = 0, c = n.length; e < u; e++) t + e < c && (r[i + e] = n[t + e]);
    return r;
  }
  function I(n, t, r) {
    var i, u, e, c = [];
    switch (n.length) {
      case 1:
        i = n[0], u = e = 0, c.push(t[i >>> 2 & 63], t[(i << 4 & 48) + (u >>> 4 & 15)], r, r);
        break;
      case 2:
        i = n[0], u = n[1], e = 0, c.push(t[i >>> 2 & 63], t[(i << 4 & 48) + (u >>> 4 & 15)], t[(u << 2 & 60) + (e >>> 6 & 3)], r);
        break;
      case 3:
        i = n[0], u = n[1], e = n[2], c.push(t[i >>> 2 & 63], t[(i << 4 & 48) + (u >>> 4 & 15)], t[(u << 2 & 60) + (e >>> 6 & 3)], t[63 & e]);
        break;
      default:
        return '';
    }
    return c.join('');
  }
  function M(n, t, r) {
    if (!n || 0 === n.length) return '';
    try {
      for (var i = 0, u = []; i < n.length; ) {
        if (!(i + 3 <= n.length)) { var e = n.slice(i); u.push(I(e, t, r)); break; }
        var c = n.slice(i, i + 3);
        u.push(I(c, t, r)), i += 3;
      }
      return u.join('');
    } catch (o) { return ''; }
  }
  function R(n) {
    var t = [];
    if (!n.length) return l(64, 0);
    if (n.length >= 64) return n.splice(0, 64);
    for (var r = 0; r < 64; r++) t[r] = n[r % n.length];
    return t;
  }
  function S(n) {
    var t,
      r = T('a7be3f3933fa8c5fcf86c4b6908b569ba1e26c1a6d7cfbf60ae4b00e074a194dac4b73e7f898541159a39d08183b76eedee3ed341e6685d2357440158394b1ff03a9004cbbb5ca7dcb7f41489a16e03dcc9c71eb3c9796685b1d01b4d56193a6e1f1a2470445c191ae49c5d82765dc82c350f263387a24a502fcbf442e2dddaad0e936d9ea22b89275307b42518fbc3a626ba806d4ecd6d725f50cc8c72fefa4551ccd6fc9b2b7ab954f815c7264c6e51f4eaf99885a79892b1b60a0b3526e57ba5d178d370958847eb9fd28f9ce0bc023f4148a2adfe632126769057043d3bd8eda0df7872629f3809ef05310e83113216afe202c460fc23e789f77d1addb5e');
    if (!n.length) return [];
    for (var i = [], u = 0, e = n.length; u < e; u++) i[u] = r[16 * ((t = n[u]) >>> 4 & 15) + (15 & t)];
    return i;
  }
  function l(n, t) { for (var r = [], i = 0; i < n; i++) r.push(t); return r; }
  function q(n, t) { return undefined === t && (t = 0), t + 256 >= 0 ? n : []; }
  function K(n, t) {
    if (!n.length) return [];
    t = Z(t);
    for (var r = [], i = 0, u = n.length; i < u; i++) r.push(w(n[i], t));
    return r;
  }
  function V(n, t) {
    if (!n.length) return [];
    t = Z(t);
    for (var r = [], i = 0, u = n.length; i < u; i++) r.push(w(n[i], t++));
    return r;
  }
  function W(n, t) {
    if (!n.length) return [];
    t = Z(t);
    for (var r = [], i = 0, u = n.length; i < u; i++) r.push(w(n[i], t--));
    return r;
  }
  function x(n, t) {
    if (!n.length) return [];
    t = Z(t);
    for (var r = [], i = 0, u = n.length; i < u; i++) r.push(Z(n[i] + t));
    return r;
  }
  function Y(n, t) {
    if (!n.length) return [];
    t = Z(t);
    for (var r = [], i = 0, u = n.length; i < u; i++) r.push(Z(n[i] + t++));
    return r;
  }
  function H(n, t) {
    if (!n.length) return [];
    t = Z(t);
    for (var r = [], i = 0, u = n.length; i < u; i++) r.push(Z(n[i] + t--));
    return r;
  }

  // ============================================================
  // 5. CRC32 / 加密
  // ============================================================
  var CRC_TABLE = (function () {
    var t = [], c, n, k;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32Hex(bytes) {
    var r = 4294967295, i = 0, u = bytes.length;
    for (; i < u; i++) r = (r >>> 8) ^ CRC_TABLE[255 & (r ^ (bytes[i] & 255))];
    return ('00000000' + ((r ^ 4294967295) >>> 0).toString(16)).slice(-8);
  }

  function addArr(n, t) {
    for (var r = [], i = t.length, u = 0, e = n.length; u < e; u++) r[u] = Z(n[u] + t[u % i]);
    return r;
  }

  function applyRounds(n) {
    for (var t = [q, K, x, V, Y, W, H], r = '037606da0296055c', i = 0, u = r.length; i < u; ) {
      var e = r.substring(i, i + 4), c = B(e.substring(0, 2)), o = B(e.substring(2, 4));
      n = t[c](n, o), i += 4;
    }
    return n;
  }

  function pad(n) {
    if (!n.length) return l(64, 0);
    var t = [], r = n.length,
        i = r % 64 <= 60 ? 64 - (r % 64) - 4 : 128 - (r % 64) - 4;
    P(n, 0, t, 0, r);
    for (var u = 0; u < i; u++) t[r + u] = 0;
    return P(p(r), 0, t, r + i, 4), t;
  }

  var BASE64_ALPHABET = 'MB.CfHUzEeJpsuGkgNwhqiSaI4Fd9L6jYKZAxn1/Vml0c5rbXRP+8tD3QTO2vWyo';
  var BASE64_PAD = '7';

  function encryptD(bytes) {
    var keyMat = N('fd6a43ae25f74398b61c03c83be37449');
    var iv = [];
    for (var i = 0; i < 4; i++) iv[i] = Z(Math.floor(256 * Math.random()));
    var key = R(A(R(keyMat), R(iv)));
    var crc = N(crc32Hex(bytes));
    var padded = pad(bytes.concat(crc));

    var out = iv.slice();
    var v = key;
    for (var off = 0; off < padded.length; off += 64) {
      var a = applyRounds(padded.slice(off, off + 64));
      a = A(a, key);
      a = addArr(a, v);
      a = A(a, v);
      a = S(S(a));
      v = a;
      out = out.concat(a);
    }
    return M(out, BASE64_ALPHABET.split(''), BASE64_PAD);
  }

  // ============================================================
  // 6. 条目编码
  // ============================================================
  function utf8Bytes(s) {
    var enc = unescape(encodeURIComponent(String(s)));
    for (var out = [], i = 0; i < enc.length; i++) out.push(Z(enc.charCodeAt(i)));
    return out;
  }

  function encodeValue(wrapper, width, value) {
    var b;
    switch (wrapper) {
      case 'un':
        b = utf8Bytes(value == null ? '' : value);
        return b.length > width ? b.slice(-width) : b;
      case 'tn':
        b = p(Number(value) >>> 0);
        return b.slice(-width);
      case '$':
        b = p(value === true ? 1 : value === false ? 2 : (value ? 1 : 2));
        return b.slice(-width);
      case 'cn':
        b = [];
        for (var i = 0; i < width.length; i++) b = b.concat(p(Number(value[i]) >>> 0).slice(-width[i]));
        return b;
      case 'fn':
        b = T(String(value));
        return b.length > width ? b.slice(-width) : b;
      default:
        return [];
    }
  }

  function encodeEntry(id, wrapper, width, value) {
    var bytes = encodeValue(wrapper, width, value);
    return [Z(id >>> 8 & 255), Z(id & 255), Z(bytes.length >>> 8 & 255), Z(bytes.length & 255)].concat(bytes);
  }

  function shuffle(arr) {
    for (var i = arr.length; i; ) {
      var r = Math.floor(Math.random() * i--);
      var t = arr[i];
      arr[i] = arr[r];
      arr[r] = t;
    }
    return arr;
  }

  // ============================================================
  // 7. 对外 API
  // ============================================================
  function getFields(productId, overrides) {
    return buildFields(productId || DEFAULT_PRODUCT_ID, overrides);
  }

  function getPayload(productId, overrides) {
    var pid = productId || DEFAULT_PRODUCT_ID;
    var fields = buildFields(pid, overrides);
    var entries = [];
    for (var k in fields) {
      if (!Object.prototype.hasOwnProperty.call(fields, k)) continue;
      var meta = META[k];
      if (!meta) continue;
      entries.push(encodeEntry(+k, meta[0], meta[1], fields[k]));
    }
    shuffle(entries);
    var flat = [].concat.apply([], entries);
    return {
      p: pid,
      v: SDK_VERSION,
      vk: VERSION_KEY,
      n: uuidHex(),
      d: encryptD(flat)
    };
  }

  function getD(productId, overrides) {
    return getPayload(productId, overrides).d;
  }

  var api = {
    getD: getD,
    getPayload: getPayload,
    getN: uuidHex,
    getFields: getFields,
    // 测试用
    _encodeValue: encodeValue,
    _encodeEntry: encodeEntry,
    _encryptD: encryptD,
    _SNAP: SNAP,
    _META: META
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.getD = getD;
    root.getPayload = getPayload;
    root.getN = uuidHex;
    root.getFields = getFields;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
