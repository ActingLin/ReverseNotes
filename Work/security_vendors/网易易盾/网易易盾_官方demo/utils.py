# -*- coding: utf-8 -*-
"""
@File    : utils.py
@Author  : Elliot Lin
@Date    : 2026/11/22 13:30
@Project : ReverseNotes
@Github  : https://github.com/ActingLin/ReverseNotes
@Desc    : 
"""
import re
import sys
import cv2
import json
import loguru
import uuid
import numpy as np


# 处理jsonp
def jsonp_handle(text):
    jsonp_re = re.compile(r'\((?P<code>.*)\)', re.S)
    match = jsonp_re.search(text)
    if not match:
        raise ValueError(f"响应不是合法的 JSONP: {text[:300]!r}")
    return json.loads(match.group('code'))


_IMG_MAGIC = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")  # jpg / png 文件头


def download_img(name, url, session):
    resp = session.get(url, timeout=15)
    if resp.status_code != 200:
        raise RuntimeError(f"图片下载失败 {resp.status_code}: {url}")
    if not resp.content.startswith(_IMG_MAGIC):
        raise ValueError(f"图片格式异常（不是 jpg/png）: {url}")
    with open(name, 'wb') as f:
        f.write(resp.content)
    loguru.logger.info(f"图片{name}下载成功")


def _imread_unicode(path, flags=cv2.IMREAD_COLOR):
    """imread 的 Unicode 安全版本。

    Windows 下 cv2.imread 使用窄字符文件 API，路径含中文（如“网易易盾”）会读失败；
    先用 np.fromfile 读字节，再 cv2.imdecode，可同时兼容中英文绝对路径。
    """
    try:
        data = np.fromfile(path, dtype=np.uint8)
        if data.size == 0:
            return None
        return cv2.imdecode(data, flags)
    except (OSError, cv2.error):
        return None


def get_slide_x(bg, front):
    # 读取图片（Unicode 安全：支持中文绝对路径）
    pg = _imread_unicode(bg, cv2.IMREAD_COLOR)  # 背景图（已还原）
    slice_img = _imread_unicode(front, cv2.IMREAD_UNCHANGED)  # 滑块图，保留 alpha

    if pg is None or slice_img is None:
        raise FileNotFoundError(f"背景图或滑块图读取失败: bg={bg}, front={front}")

    # 滑块图带 alpha 时先剥掉 alpha（TM_CCORR_NORMED + mask 在本站点会匹配到右侧亮色区域，弃用）
    if slice_img.ndim == 3 and slice_img.shape[2] == 4:
        slice_img = slice_img[:, :, :3]

    pg_gray = cv2.cvtColor(pg, cv2.COLOR_BGR2GRAY)
    sp_gray = cv2.cvtColor(slice_img, cv2.COLOR_BGR2GRAY)

    # 边缘检测：突出缺口轮廓，抵消颜色/亮度差异
    pg_edge = cv2.Canny(pg_gray, 100, 200)
    sp_edge = cv2.Canny(sp_gray, 100, 200)

    result = cv2.matchTemplate(pg_edge, sp_edge, cv2.TM_CCOEFF_NORMED)

    # 取最大匹配位置
    min_val, max_val, min_loc, max_loc = cv2.minMaxLoc(result)
    x = max_loc[0]

    return x


def get_jigsaw_captchaId(text):
    pattern = r'captchaId\s*:\s*["\']([0-9a-f]{32})["\']'
    match = re.search(pattern, text)

    if match:
        captcha_id = match.group(1)
        loguru.logger.success(f"匹配到 captchaId: {captcha_id}")
        return captcha_id
    else:
        loguru.logger.error("未匹配到 captchaId")
        return None


def get_dt(text):
    get_resp_json = jsonp_handle(text)
    if get_resp_json.get('error') != 0:
        # 参数失效/指纹被拒时服务端会返回 error != 0 且 data 为 None，这里给出明确提示
        # __JSONP_7taiwhs_0({"error":100,"msg":"param check error"});
        loguru.logger.error(f"获取验证码失败: {get_resp_json}")
        loguru.logger.error(f"程序停止运行！！！")
        sys.exit(1)
    dt = get_resp_json.get('data').get('dt')
    return dt


def get_irToken(text):
    resp_json = json.loads(text)
    # /v4/j/up 的响应以 code 为准（SDK 里判断的是 n.code === 200）；
    # 兼容部分抓包里出现的 ok:true 形式。
    code = resp_json.get('code')
    ok = resp_json.get('ok')
    success = (code == 200) if code is not None else (ok is True)
    if not success:
        loguru.logger.error(f"获取 irToken 失败: {resp_json}")
        loguru.logger.error(f"程序停止运行！！！")
        sys.exit(1)
    data = resp_json.get('data') or {}
    tk = data.get('tk')
    if not tk:
        loguru.logger.error(f"响应中缺少 data.tk: {resp_json}")
        loguru.logger.error(f"程序停止运行！！！")
        sys.exit(1)
    return tk

def uuid4_hex():
    return uuid.uuid4().hex


