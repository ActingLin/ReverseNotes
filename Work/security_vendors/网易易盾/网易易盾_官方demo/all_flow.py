# -*- coding: utf-8 -*-
"""
@File    : all_flow.py
@Author  : Elliot Lin
@Date    : 2026/11/28 22:46
@Project : ReverseNotes
@Github  : https://github.com/ActingLin/ReverseNotes
@Desc    : 易盾滑块完整流程
           1) /api/v2/getconf  -> dt
           2) /v4/j/up         -> irToken（get_d.js 生成 p/v/vk/n/d）
           3) /api/v3/get      -> token + bg/front（get_fp.js 刷新 fp）
           4) 识别缺口 + 生成轨迹
           5) /api/v3/check    -> get_data.js 生成 data
"""
import json
import os

from curl_cffi import requests
import execjs
import loguru

from trace import BezierTrajectory
from utils import jsonp_handle, download_img, get_slide_x, get_dt, get_irToken

# ============================ 常量 ============================
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# get_data.js 需要 require 同目录树下的 get_cb_pure.js；
# 它用这个环境变量作为锚点，避免依赖进程当前工作目录。
os.environ.setdefault("YIDUN_BASE_DIR", BASE_DIR)

JIGSAW_CAPTCHA_ID = "07e2387ab53a4d6f930b8d9a9be71bdf"
PRODUCT_ID = "YD00192283058223"       # 与 get_d.js 快照里的 appId 一致
SDK_VERSION = "2.0.13_yanzhengma"
VERSION_KEY = "d44593ca"
REFERER = "https://dun.163.com/trial/jigsaw"
ORIGIN = "https://dun.163.com"
ZONE_ID = "CN31"

# ⚠ dpr 必须与 get_d.js 指纹快照里的 devicePixelRatio 一致：
#   浏览器里 dpr = window.devicePixelRatio || 1，快照字段 203 = 1。
#   原脚本写 1.5 会与 d 里的指纹自相矛盾，容易被风控关联扣分。
DPR = "1"


# ============================ 工具 ============================
def load_js(name):
    """编译 BASE_DIR 下的 JS。"""
    path = os.path.join(BASE_DIR, name)
    with open(path, encoding="utf-8") as f:
        return execjs.compile(f.read())


def create_session():
    session = requests.Session(impersonate="chrome")
    session.headers.update({
        "user-agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
        ),
        "accept-language": "zh-CN,zh;q=0.9",
    })
    return session


def get_conf(session):
    """第一次 getconf：返回 dt（服务端会把 id 与 dt 绑定）。"""
    params = {
        "referer": REFERER,
        "zoneId": "",
        "id": JIGSAW_CAPTCHA_ID,
        "ipv6": "false",
        "runEnv": "10",
        "iv": "5",
        "type": "2",
        "loadVersion": "2.5.4",
        "callback": "__JSONP_7taiwhs_0",
    }
    resp = session.get(
        "https://c.dun.163.com/api/v2/getconf",
        params=params,
        headers={"Referer": REFERER},
        timeout=10,
    )
    loguru.logger.info(f"getconf: {resp.text}")
    return get_dt(resp.text)


def refresh_ir_token(session, ir):
    """请求 /v4/j/up 换取 irToken（响应里的 tk）。

    流程文档：每次 /api/v3/get 前都要重新请求一次 /v4/j/up。
    """
    payload = ir.call("getPayload")  # {'p','v','vk','n','d'}，与真机请求体结构一致
    resp = session.post(
        "https://ir-sdk.dun.163.com/v4/j/up",
        headers={
            "Origin": ORIGIN,
            "Referer": "https://dun.163.com/",
            "content-type": "text/plain",  # SDK 实际发送的是 JSON 文本，不是 application/json
        },
        data=json.dumps(payload, separators=(",", ":")),
        timeout=10,
    )
    loguru.logger.info(f"up: {resp.text}")
    return get_irToken(resp.text)


def get_captcha(session, ir, cb_js, dt, fp_value):
    """请求 /api/v3/get；失败时换新的 irToken 重试一次。"""
    last_result = None
    for attempt in range(1, 3):
        ir_token = refresh_ir_token(session, ir)
        cb = cb_js.call("getCb")

        params = {
            "referer": REFERER,
            "zoneId": ZONE_ID,
            "dt": dt,
            "irToken": ir_token,
            "id": JIGSAW_CAPTCHA_ID,
            # fp 只有 15 分钟有效期：由 get_fp.js 用解密出来的设备模板重新加密
            "fp": fp_value,
            "https": "true",
            "type": "2",
            "version": "2.28.5",
            "dpr": DPR,
            "dev": "3",
            "cb": cb,
            "ipv6": "false",
            "runEnv": "10",
            "group": "",
            "scene": "",
            "lang": "zh-CN",
            "sdkVersion": "",
            "loadVersion": "2.5.4",
            "iv": "4",
            "user": "",
            "width": "320",
            "audio": "false",
            "sizeType": "10",
            "smsVersion": "v3",
            # 第一次 get 时 token 为空；刷新验证码时才带上一次响应里的 token
            "token": "",
            "callback": f"__JSONP_qiknqza_{attempt}",
        }

        resp = session.get("https://c.dun.163yun.com/api/v3/get", params=params, timeout=10)
        loguru.logger.info(f"get: {resp.text[:800]}")
        result = jsonp_handle(resp.text)
        if result.get("error") == 0:
            return result

        last_result = result
        loguru.logger.warning(f"get 失败（第 {attempt} 次）: {result}")

    raise SystemExit(f"获取验证码失败: {last_result}")


def align_track_end(track, target_x):
    """trace.py 生成的轨迹终点约为 target_x + 10（过冲后没有回拉）。

    check 里的 p 字段用的是 parseInt(left)/width，left=x；
    如果轨迹终点停在 x+10，服务端关联轨迹与位移时会不一致。
    这里补 3 帧把 x 拉回 target_x。
    """
    if not track:
        return track
    last_x = track[-1][0]
    if last_x == target_x:
        return track

    last_t = track[-1][2]
    steps = 3
    for i in range(1, steps + 1):
        nx = round(last_x + (target_x - last_x) * i / steps)
        nt = last_t + 16 * i
        track.append([nx, 2, nt, 1])
    return track


def solve_and_check(session, cb_js, data_js, dt, token, x):
    """生成轨迹 -> get_data.js 生成 data -> 请求 /api/v3/check。"""
    track = BezierTrajectory().generate_trajectory(x)
    track = align_track_end(track, x)

    # getData(token, atomTraceData, left)：token 是 get 返回的验证码 token
    data_obj = data_js.call("getData", token, track, x)
    # 浏览器的 data 参数是 JSON 字符串（JSON.stringify 的结果），
    # 不能把 Python dict 直接塞进 GET 参数，否则会变成单引号 repr。
    data_str = json.dumps(data_obj, separators=(",", ":"), ensure_ascii=False)

    cb = cb_js.call("getCb")
    params = {
        "referer": REFERER,
        "zoneId": ZONE_ID,
        "dt": dt,
        "id": JIGSAW_CAPTCHA_ID,
        "token": token,
        "data": data_str,
        "width": "320",
        "type": "2",
        "version": "2.28.5",
        "cb": cb,
        "user": "",
        "extraData": "",
        "bf": "0",
        "runEnv": "10",
        "sdkVersion": "",
        "loadVersion": "2.5.4",
        "iv": "4",
        "callback": "__JSONP_yd59tnx_3",
    }

    resp = session.get("https://c.dun.163.com/api/v3/check", params=params, timeout=10)
    loguru.logger.info(f"check: {resp.text}")

    try:
        result = jsonp_handle(resp.text)
    except ValueError:
        try:
            result = json.loads(resp.text)
        except json.JSONDecodeError:
            loguru.logger.error(f"check 响应无法解析: {resp.text[:300]}")
            return None

    if result.get("error") != 0:
        loguru.logger.error(f"check 失败: {result}")
    else:
        loguru.logger.success(f"check 成功: {result}")
    return result


def main():
    session = create_session()

    # 每个 JS 只编译一次（get_cb/get_data 在后面会重复调用）
    ir = load_js("get_d.js")
    fp_js = load_js("get_fp.js")
    cb_js = load_js("get_cb.js")
    data_js = load_js("get_data.js")

    dt = get_conf(session)
    loguru.logger.success(f"dt: {dt}")

    fp_value = fp_js.call("getFp", "dun.163.com")
    loguru.logger.success(f"fp: {fp_value}")

    result = get_captcha(session, ir, cb_js, dt, fp_value)
    data = result.get("data") or {}
    token = data.get("token")
    bg_list = data.get("bg") or []
    front_list = data.get("front") or []

    if not token or not bg_list or not front_list:
        raise SystemExit(f"get 响应缺少 token/bg/front: {result}")

    loguru.logger.success(f"token: {token}")

    bg_path = os.path.join(BASE_DIR, "bg.jpg")
    front_path = os.path.join(BASE_DIR, "front.png")
    download_img(bg_path, bg_list[0], session)
    download_img(front_path, front_list[0], session)

    x = get_slide_x(bg_path, front_path)
    loguru.logger.success(f"缺口距离 x: {x}")

    solve_and_check(session, cb_js, data_js, dt, token, x)


if __name__ == "__main__":
    main()
