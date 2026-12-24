# -*- coding: utf-8 -*-
r"""benchmark_adb_arena.py — Tầng 2: Đấu trường APK đối kháng (LPN Field AI vs LVTField) qua ADB.

Chạy trên GitHub Actions ubuntu-latest có Android Emulator KVM (API 33 x86_64):
- Tải động LPN-Field-AI-Android.apk từ Release mới nhất của chính kho.
- Tải động LVTField APK mới nhất từ trang công khai https://lvtfield.lvtcenter.it.com/
  (tuyệt đối KHÔNG commit LVT APK vào git; xóa /tmp/arena_apks sau phiên).
- Đo chính xác 5 bài thi thực chiến giống hệt nhau trên cùng 1 máy ảo Android:
  1. Dung lượng APK, dung lượng sau cài đặt, thời gian cài đặt (s).
  2. Cold Start 3 lần (adb shell am start -W -> avg TotalTime ms).
  3. Độ mượt khung hình (20 swipe -> dumpsys gfxinfo) & RAM (dumpsys meminfo Total PSS MB).
  4. Bền bỉ GPS khi tắt màn hình 90s (15 điểm tuyến Cam Lộ, Quảng Trị + kiểm tra pidof/services/logcat crash).
  5. Chụp ảnh màn hình bằng chứng (adb exec-out screencap).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

LPN_APK_URL = "https://github.com/lephucnhat/lpn-field-ai-android/releases/latest/download/LPN-Field-AI-Android.apk"
LVT_PAGE_URL = "https://lvtfield.lvtcenter.it.com/"
TMP_APK_DIR = Path("/tmp/arena_apks")
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

# 15 GPS fixes along a forest route in Cam Lo, Quang Tri (lon, lat, alt)
CAM_LO_ROUTE = [
    (round(106.9825 + i * 0.0010, 6), round(16.8055 + i * 0.0010, 6), 45 + i * 3)
    for i in range(15)
]


def run_cmd(cmd: List[str], timeout: int = 120, check: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, errors="ignore", timeout=timeout, check=check)


def adb(args: List[str], timeout: int = 90) -> subprocess.CompletedProcess:
    return run_cmd(["adb"] + args, timeout=timeout, check=False)


def adb_shell(cmd_str: str, timeout: int = 60) -> str:
    p = adb(["shell", cmd_str], timeout=timeout)
    return (p.stdout or "").strip()


def find_aapt2() -> Optional[str]:
    sdk_root = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or "/usr/local/lib/android/sdk"
    bt_root = Path(sdk_root) / "build-tools"
    if bt_root.exists():
        cands = sorted(bt_root.rglob("aapt2"))
        if cands:
            return str(cands[-1])
    w = shutil.which("aapt2")
    return w


def is_valid_apk(path: Path) -> Tuple[bool, str]:
    if not path.exists():
        return False, "file missing"
    sz = path.stat().st_size
    if sz < 200_000:
        return False, f"too small ({sz} bytes)"
    try:
        with zipfile.ZipFile(path, "r") as zf:
            names = set(zf.namelist())
            if "AndroidManifest.xml" not in names:
                return False, "missing AndroidManifest.xml"
            return True, f"valid apk ({sz} bytes)"
    except Exception as exc:
        return False, f"invalid zip/apk: {exc}"


def download_file(url: str, dest: Path, timeout: int = 180) -> Dict[str, Any]:
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            final_url = resp.geturl()
            ctype = resp.headers.get("Content-Type", "")
            if "text/html" in ctype.lower():
                # Could be a Google Drive interstitial; save snippet only
                body = resp.read(2048).decode("utf-8", "ignore")
                return {
                    "ok": False,
                    "url": url,
                    "final_url": final_url,
                    "http_status": status,
                    "reason": f"returned HTML instead of APK (content-type={ctype})",
                    "snippet": body[:200],
                }
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("wb") as f:
                while True:
                    chunk = resp.read(131072)
                    if not chunk:
                        break
                    f.write(chunk)
        ok_apk, msg = is_valid_apk(dest)
        return {
            "ok": ok_apk,
            "url": url,
            "final_url": final_url,
            "http_status": status,
            "size_bytes": dest.stat().st_size if dest.exists() else 0,
            "elapsed_sec": round(time.time() - t0, 2),
            "reason": msg,
        }
    except Exception as exc:
        return {"ok": False, "url": url, "reason": str(exc)[:240], "elapsed_sec": round(time.time() - t0, 2)}


def discover_lvt_apk_urls() -> List[str]:
    urls: List[str] = []
    try:
        req = urllib.request.Request(LVT_PAGE_URL, headers={"User-Agent": USER_AGENT})
        html = urllib.request.urlopen(req, timeout=25).read().decode("utf-8", "ignore")
        # Priority 1: GitHub release .apk
        gh_apks = re.findall(r"https?://github\.com/[^\s\"'<>]+\.apk[^\s\"'<>]*", html, re.I)
        for u in gh_apks:
            if u not in urls:
                urls.append(u)
        # Priority 2: direct /downloads/*.apk on same domain
        rel_apks = re.findall(r"href=[\"']([^\"']*\.apk(?:\?[^\"']*)?)[\"']", html, re.I)
        for r in rel_apks:
            full = urllib.parse.urljoin(LVT_PAGE_URL, r)
            if full not in urls:
                urls.append(full)
        # Priority 3: Google Drive direct download links mentioning export=download
        gd_links = re.findall(r"https?://drive\.(?:usercontent\.)?google\.com/[^\s\"'<>]+", html, re.I)
        for g in gd_links:
            g_clean = g.replace("&amp;", "&")
            if g_clean not in urls and "export=download" in g_clean:
                urls.append(g_clean)
    except Exception as exc:
        print(f"[LVT DISCOVER] warn: {exc}", flush=True)
    return urls


def extract_apk_info(apk_path: Path, aapt2_bin: Optional[str]) -> Dict[str, Any]:
    info: Dict[str, Any] = {
        "apk_bytes": apk_path.stat().st_size,
        "apk_mb": round(apk_path.stat().st_size / (1024 * 1024), 2),
        "package": "",
        "version_name": "",
        "version_code": "",
        "activity": "",
        "min_sdk": "",
        "target_sdk": "",
    }
    if not aapt2_bin:
        return info
    p = run_cmd([aapt2_bin, "dump", "badging", str(apk_path)], timeout=30)
    txt = p.stdout or ""
    m_pkg = re.search(r"package:\s*name='([^']+)'\s+versionCode='([^']*)'\s+versionName='([^']*)'", txt)
    if m_pkg:
        info["package"], info["version_code"], info["version_name"] = m_pkg.group(1), m_pkg.group(2), m_pkg.group(3)
    m_act = re.search(r"launchable-activity:\s*name='([^']+)'", txt)
    if m_act:
        info["activity"] = m_act.group(1)
    m_min = re.search(r"sdkVersion:'([^']+)'", txt)
    if m_min:
        info["min_sdk"] = m_min.group(1)
    m_tgt = re.search(r"targetSdkVersion:'([^']+)'", txt)
    if m_tgt:
        info["target_sdk"] = m_tgt.group(1)
    # Inspect bundled native ABIs directly from APK zip entries
    abis = set()
    try:
        with zipfile.ZipFile(apk_path, "r") as zf:
            for nm in zf.namelist():
                if nm.startswith("lib/") and nm.count("/") >= 2:
                    abis.add(nm.split("/")[1])
    except Exception:
        pass
    info["native_abis"] = sorted(abis)
    return info


def get_screen_size() -> Tuple[int, int]:
    out = adb_shell("wm size")
    m = re.search(r"(\d+)x(\d+)", out)
    if m:
        return int(m.group(1)), int(m.group(2))
    return 1080, 2400


def screencap(out_path: Path) -> bool:
    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        p = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=25)
        if p.returncode == 0 and len(p.stdout) > 500 and p.stdout[:8] == b"\x89PNG\r\n\x1a\n":
            out_path.write_bytes(p.stdout)
            return True
    except Exception as exc:
        print(f"[SCREENCAP WARN] {out_path.name}: {exc}", flush=True)
    return False


def dismiss_dialogs_if_any() -> None:
    # Dismiss common Android system/permission dialogs via safe back/enter only if ANR dialog shows
    adb_shell("wm dismiss-keyguard")


def parse_gfxinfo(raw: str) -> Dict[str, Any]:
    res: Dict[str, Any] = {
        "total_frames": 0,
        "janky_frames": 0,
        "janky_pct": 0.0,
        "p50_ms": 0.0,
        "p90_ms": 0.0,
        "p95_ms": 0.0,
        "p99_ms": 0.0,
    }
    m_tot = re.search(r"Total frames rendered:\s*(\d+)", raw)
    if m_tot:
        res["total_frames"] = int(m_tot.group(1))
    m_j = re.search(r"Janky frames:\s*(\d+)\s*\(([\d.]+)%\)", raw)
    if m_j:
        res["janky_frames"] = int(m_j.group(1))
        res["janky_pct"] = float(m_j.group(2))
    for key, pat in [
        ("p50_ms", r"50th percentile:\s*([\d.]+)ms"),
        ("p90_ms", r"90th percentile:\s*([\d.]+)ms"),
        ("p95_ms", r"95th percentile:\s*([\d.]+)ms"),
        ("p99_ms", r"99th percentile:\s*([\d.]+)ms"),
    ]:
        m = re.search(pat, raw)
        if m:
            res[key] = float(m.group(1))
    return res


def parse_meminfo(raw: str) -> Dict[str, Any]:
    res: Dict[str, Any] = {
        "total_pss_kb": 0,
        "total_pss_mb": 0.0,
        "total_rss_mb": 0.0,
        "native_heap_mb": 0.0,
        "dalvik_heap_mb": 0.0,
    }
    m_pss = re.search(r"TOTAL PSS:\s*(\d+)", raw)
    if not m_pss:
        m_pss = re.search(r"^\s*TOTAL\s+(\d+)", raw, re.M)
    if m_pss:
        kb = int(m_pss.group(1))
        res["total_pss_kb"] = kb
        res["total_pss_mb"] = round(kb / 1024.0, 2)
    m_rss = re.search(r"TOTAL RSS:\s*(\d+)", raw)
    if m_rss:
        res["total_rss_mb"] = round(int(m_rss.group(1)) / 1024.0, 2)
    m_nat = re.search(r"Native Heap\s+(\d+)", raw)
    if m_nat:
        res["native_heap_mb"] = round(int(m_nat.group(1)) / 1024.0, 2)
    m_dal = re.search(r"Dalvik Heap\s+(\d+)", raw)
    if m_dal:
        res["dalvik_heap_mb"] = round(int(m_dal.group(1)) / 1024.0, 2)
    return res


def get_installed_size_mb(pkg: str) -> float:
    pm_path = adb_shell(f"pm path {pkg}")
    total_kb = 0
    for line in pm_path.splitlines():
        if line.startswith("package:"):
            apk_dir = str(Path(line.split("package:", 1)[1].strip()).parent)
            du = adb_shell(f"du -sk {apk_dir}")
            m = re.match(r"(\d+)", du.strip())
            if m:
                total_kb += int(m.group(1))
    du_data = adb_shell(f"du -sk /data/data/{pkg} 2>/dev/null || true")
    m2 = re.match(r"(\d+)", du_data.strip())
    if m2:
        total_kb += int(m2.group(1))
    return round(total_kb / 1024.0, 2) if total_kb > 0 else 0.0


def grant_location_permissions(pkg: str) -> List[str]:
    perms = [
        "android.permission.ACCESS_FINE_LOCATION",
        "android.permission.ACCESS_COARSE_LOCATION",
        "android.permission.ACCESS_BACKGROUND_LOCATION",
        "android.permission.POST_NOTIFICATIONS",
        "android.permission.CAMERA",
    ]
    granted: List[str] = []
    for perm in perms:
        p = adb(["shell", "pm", "grant", pkg, perm], timeout=15)
        if p.returncode == 0:
            granted.append(perm.split(".")[-1])
    return granted


def run_single_app_benchmark(
    label: str,
    apk_path: Path,
    apk_info: Dict[str, Any],
    out_dir: Path,
    screen_w: int,
    screen_h: int,
) -> Dict[str, Any]:
    pkg = apk_info["package"]
    act = apk_info["activity"]
    if not pkg:
        return {"label": label, "ok": False, "error": "Could not extract package name via aapt2"}
    comp = f"{pkg}/{act}" if act else ""
    shots_dir = out_dir / "screenshots"
    raw_dir = out_dir / "raw_logs"
    raw_dir.mkdir(parents=True, exist_ok=True)

    print(f"\n================ BENCHMARK: {label.upper()} ({pkg} v{apk_info['version_name']}) ================", flush=True)
    res: Dict[str, Any] = {
        "label": label,
        "ok": True,
        "apk_info": apk_info,
        "test1_install": {},
        "test2_cold_start": {},
        "test3_smoothness_ram": {},
        "test4_gps_screen_off_90s": {},
        "screenshots": [],
    }

    # --- TEST 1: INSTALL & SIZE ---
    adb(["uninstall", pkg], timeout=45)
    t_ins = time.time()
    p_ins = adb(["install", "-r", "-g", str(apk_path)], timeout=180)
    ins_sec = round(time.time() - t_ins, 2)
    if p_ins.returncode != 0:
        # Retry without -g in case older flag issue
        t_ins = time.time()
        p_ins = adb(["install", "-r", str(apk_path)], timeout=180)
        ins_sec = round(time.time() - t_ins, 2)
    ins_ok = p_ins.returncode == 0 and "Success" in (p_ins.stdout + p_ins.stderr)
    if not ins_ok:
        res["ok"] = False
        res["test1_install"] = {
            "installed": False,
            "apk_mb": apk_info["apk_mb"],
            "apk_bytes": apk_info["apk_bytes"],
            "install_sec": ins_sec,
            "error": (p_ins.stdout + p_ins.stderr).strip()[:300],
        }
        print(f"[{label}] INSTALL FAILED: {res['test1_install']['error']}", flush=True)
        return res

    granted = grant_location_permissions(pkg)
    installed_mb = get_installed_size_mb(pkg)
    res["test1_install"] = {
        "installed": True,
        "apk_mb": apk_info["apk_mb"],
        "apk_bytes": apk_info["apk_bytes"],
        "installed_size_mb": installed_mb,
        "install_sec": ins_sec,
        "permissions_granted": granted,
    }
    print(f"[{label}] Test 1: APK={apk_info['apk_mb']} MB | Installed={installed_mb} MB | Install={ins_sec}s | perms={granted}", flush=True)

    # Resolve launch component if aapt2 missed it
    if not comp:
        resolved = adb_shell(f"cmd package resolve-activity --brief {pkg} | tail -n 1")
        if "/" in resolved:
            comp = resolved.strip()

    # Wake screen & unlock before launches
    adb_shell("input keyevent 224")
    dismiss_dialogs_if_any()

    # --- TEST 2: COLD START (3x) ---
    total_times: List[int] = []
    wait_times: List[int] = []
    raw_starts: List[str] = []
    for i in range(1, 4):
        adb(["shell", "am", "force-stop", pkg], timeout=20)
        time.sleep(2.0)
        p_st = adb(["shell", "am", "start", "-W", "-n", comp], timeout=60) if comp else adb(["shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"], timeout=60)
        out_st = (p_st.stdout or "") + "\n" + (p_st.stderr or "")
        raw_starts.append(out_st.strip())
        m_tot = re.search(r"TotalTime:\s*(\d+)", out_st)
        m_wait = re.search(r"WaitTime:\s*(\d+)", out_st)
        if m_tot:
            total_times.append(int(m_tot.group(1)))
        if m_wait:
            wait_times.append(int(m_wait.group(1)))
        if i == 1:
            time.sleep(3.0)
            s1 = shots_dir / f"01_{label}_launch.png"
            if screencap(s1):
                res["screenshots"].append(s1.name)
    res["test2_cold_start"] = {
        "component": comp,
        "runs_total_ms": total_times,
        "avg_total_ms": round(sum(total_times) / len(total_times), 1) if total_times else None,
        "min_total_ms": min(total_times) if total_times else None,
        "max_total_ms": max(total_times) if total_times else None,
        "runs_wait_ms": wait_times,
        "avg_wait_ms": round(sum(wait_times) / len(wait_times), 1) if wait_times else None,
    }
    print(f"[{label}] Test 2 Cold Start: {total_times} ms -> avg={res['test2_cold_start']['avg_total_ms']} ms", flush=True)

    # --- TEST 3: SMOOTHNESS (20 SWIPES) & RAM PSS ---
    time.sleep(5.0)
    dismiss_dialogs_if_any()
    s2 = shots_dir / f"02_{label}_active.png"
    if screencap(s2):
        res["screenshots"].append(s2.name)

    adb(["shell", "dumpsys", "gfxinfo", pkg, "reset"], timeout=20)
    cx = screen_w // 2
    cy_mid = int(screen_h * 0.50)
    dx = int(screen_w * 0.28)
    dy = int(screen_h * 0.14)
    for i in range(20):
        if i % 4 == 0:
            x1, y1, x2, y2 = cx + dx, cy_mid, cx - dx, cy_mid
        elif i % 4 == 1:
            x1, y1, x2, y2 = cx - dx, cy_mid, cx + dx, cy_mid
        elif i % 4 == 2:
            x1, y1, x2, y2 = cx, cy_mid + dy, cx, cy_mid - dy
        else:
            x1, y1, x2, y2 = cx, cy_mid - dy, cx, cy_mid + dy
        adb(["shell", "input", "swipe", str(x1), str(y1), str(x2), str(y2), "220"], timeout=15)
        time.sleep(0.15)

    time.sleep(0.8)
    gfx_raw = adb_shell(f"dumpsys gfxinfo {pkg}", timeout=30)
    mem_raw = adb_shell(f"dumpsys meminfo {pkg}", timeout=30)
    (raw_dir / f"{label}_gfxinfo.txt").write_text(gfx_raw, encoding="utf-8")
    (raw_dir / f"{label}_meminfo.txt").write_text(mem_raw, encoding="utf-8")

    gfx = parse_gfxinfo(gfx_raw)
    mem = parse_meminfo(mem_raw)
    s3 = shots_dir / f"03_{label}_after_swipe.png"
    if screencap(s3):
        res["screenshots"].append(s3.name)

    res["test3_smoothness_ram"] = {"gfxinfo": gfx, "meminfo": mem}
    print(
        f"[{label}] Test 3: frames={gfx['total_frames']} | janky={gfx['janky_frames']} ({gfx['janky_pct']}%) | "
        f"p95={gfx['p95_ms']}ms | PSS={mem['total_pss_mb']} MB | RSS={mem['total_rss_mb']} MB",
        flush=True,
    )

    # --- TEST 4: 90s SCREEN-OFF GPS ENDURANCE ---
    adb(["logcat", "-c"], timeout=15)
    adb(["shell", "am", "start", "-n", comp], timeout=30) if comp else None
    time.sleep(4.0)
    pid_start = adb_shell(f"pidof {pkg}")

    # Turn screen OFF
    adb(["shell", "input", "keyevent", "26"], timeout=15)
    time.sleep(1.5)
    power_off_state = adb_shell("dumpsys power | grep -E 'mWakefulness=|Display Power:' | head -n 3")

    fixes_sent = 0
    pid_mid = ""
    for idx, (lon, lat, alt) in enumerate(CAM_LO_ROUTE):
        p_fix = adb(["emu", "geo", "fix", str(lon), str(lat), str(alt)], timeout=15)
        if p_fix.returncode == 0:
            fixes_sent += 1
        if idx == 7:
            pid_mid = adb_shell(f"pidof {pkg}")
        time.sleep(6.0)

    # Check alive while screen still off
    pid_end_off = adb_shell(f"pidof {pkg}")
    svc_raw = adb_shell(f"dumpsys activity services {pkg}", timeout=25)
    (raw_dir / f"{label}_services.txt").write_text(svc_raw, encoding="utf-8")
    has_fg_svc = "isForeground=true" in svc_raw
    service_count = len(re.findall(r"\* ServiceRecord\{", svc_raw))

    # Wake screen ON
    adb(["shell", "input", "keyevent", "224"], timeout=15)
    dismiss_dialogs_if_any()
    time.sleep(2.5)
    pid_end_on = adb_shell(f"pidof {pkg}")

    # Crash & ANR scan
    crash_buf = adb_shell("logcat -d -b crash", timeout=25)
    err_buf = adb_shell("logcat -d -t 500 *:E", timeout=25)
    (raw_dir / f"{label}_logcat_crash.txt").write_text(crash_buf + "\n---ERR---\n" + err_buf, encoding="utf-8")
    fatal_hits = len(re.findall(rf"FATAL EXCEPTION|Process:\s*{re.escape(pkg)}|ANR in {re.escape(pkg)}", crash_buf + "\n" + err_buf))
    # Count fatal hits strictly tied to this package
    pkg_crash_count = 0
    if pkg in crash_buf and ("FATAL EXCEPTION" in crash_buf or "Process: " + pkg in crash_buf):
        pkg_crash_count += max(1, crash_buf.count(f"Process: {pkg}"))
    pkg_anr_count = len(re.findall(rf"ANR in {re.escape(pkg)}", err_buf))

    s4 = shots_dir / f"04_{label}_after_90s_gps.png"
    if screencap(s4):
        res["screenshots"].append(s4.name)

    res["test4_gps_screen_off_90s"] = {
        "gps_fixes_sent": fixes_sent,
        "duration_sec": 90,
        "power_state_while_off": power_off_state,
        "pid_start": pid_start,
        "pid_at_45s": pid_mid,
        "pid_at_90s_screen_off": pid_end_off,
        "pid_after_wake": pid_end_on,
        "alive_throughout": bool(pid_start and pid_end_off and pid_start == pid_end_off),
        "alive_after_wake": bool(pid_end_on),
        "active_services_count": service_count,
        "has_foreground_service": has_fg_svc,
        "crash_count": pkg_crash_count,
        "anr_count": pkg_anr_count,
        "raw_fatal_mentions": fatal_hits,
    }
    print(
        f"[{label}] Test 4 GPS 90s: fixes={fixes_sent}/15 | alive={res['test4_gps_screen_off_90s']['alive_throughout']} | "
        f"fg_service={has_fg_svc} ({service_count} svc) | crash={pkg_crash_count} | ANR={pkg_anr_count}",
        flush=True,
    )

    # Stop & clean between apps so second app gets fair memory baseline
    adb(["shell", "am", "force-stop", pkg], timeout=20)
    adb(["uninstall", pkg], timeout=45)
    time.sleep(2.0)
    return res


def build_summary_md(report: Dict[str, Any]) -> str:
    lpn = report.get("apps", {}).get("lpn", {})
    lvt = report.get("apps", {}).get("lvt", {})
    lines = [
        "# Kết quả Đấu trường ADB trên GitHub Actions (LPN Field AI vs LVTField)",
        "",
        f"- **Thời điểm:** `{report.get('timestamp_utc')}`",
        f"- **Thiết bị ảo:** `{report.get('device', {}).get('model', 'Emulator')}` | Android `{report.get('device', {}).get('android_version', '?')}` (API `{report.get('device', {}).get('api_level', '?')}`) | `{report.get('device', {}).get('screen', '?')}`",
        f"- **Trạng thái tải LPN:** `{report.get('downloads', {}).get('lpn', {}).get('ok')}` ({report.get('downloads', {}).get('lpn', {}).get('reason')})",
        f"- **Trạng thái tải LVT:** `{report.get('downloads', {}).get('lvt', {}).get('ok')}` ({report.get('downloads', {}).get('lvt', {}).get('reason')})",
        "",
        "| Hạng mục | LPN Field AI APK | LVTField APK | Ghi chú |",
        "| :--- | :---: | :---: | :--- |",
    ]

    def g(app: Dict[str, Any], *keys: str) -> Any:
        cur: Any = app
        for k in keys:
            if not isinstance(cur, dict):
                return None
            cur = cur.get(k)
        return cur

    rows = [
        ("Gói ứng dụng", g(lpn, "apk_info", "package"), g(lvt, "apk_info", "package"), ""),
        ("Phiên bản", g(lpn, "apk_info", "version_name"), g(lvt, "apk_info", "version_name"), ""),
        ("Dung lượng .APK (MB)", g(lpn, "test1_install", "apk_mb"), g(lvt, "test1_install", "apk_mb"), "Thấp hơn = tốt hơn"),
        ("Dung lượng sau cài (MB)", g(lpn, "test1_install", "installed_size_mb"), g(lvt, "test1_install", "installed_size_mb"), "Thấp hơn = tốt hơn"),
        ("Thời gian cài đặt (s)", g(lpn, "test1_install", "install_sec"), g(lvt, "test1_install", "install_sec"), "Thấp hơn = tốt hơn"),
        ("Cold Start TB (ms)", g(lpn, "test2_cold_start", "avg_total_ms"), g(lvt, "test2_cold_start", "avg_total_ms"), "3 lần đo, thấp hơn = nhanh hơn"),
        ("Tổng khung hình (20 swipe)", g(lpn, "test3_smoothness_ram", "gfxinfo", "total_frames"), g(lvt, "test3_smoothness_ram", "gfxinfo", "total_frames"), ""),
        ("Janky frames (%)", g(lpn, "test3_smoothness_ram", "gfxinfo", "janky_pct"), g(lvt, "test3_smoothness_ram", "gfxinfo", "janky_pct"), "Thấp hơn = mượt hơn"),
        ("Render P95 (ms)", g(lpn, "test3_smoothness_ram", "gfxinfo", "p95_ms"), g(lvt, "test3_smoothness_ram", "gfxinfo", "p95_ms"), "Thấp hơn = mượt hơn"),
        ("RAM Total PSS (MB)", g(lpn, "test3_smoothness_ram", "meminfo", "total_pss_mb"), g(lvt, "test3_smoothness_ram", "meminfo", "total_pss_mb"), "Thấp hơn = nhẹ hơn"),
        ("GPS tắt màn 90s còn sống", g(lpn, "test4_gps_screen_off_90s", "alive_throughout"), g(lvt, "test4_gps_screen_off_90s", "alive_throughout"), "15 fix Cam Lộ QT"),
        ("Foreground Service", g(lpn, "test4_gps_screen_off_90s", "has_foreground_service"), g(lvt, "test4_gps_screen_off_90s", "has_foreground_service"), ""),
        ("Số lần Crash", g(lpn, "test4_gps_screen_off_90s", "crash_count"), g(lvt, "test4_gps_screen_off_90s", "crash_count"), "0 = đạt chuẩn"),
        ("Số lần ANR", g(lpn, "test4_gps_screen_off_90s", "anr_count"), g(lvt, "test4_gps_screen_off_90s", "anr_count"), "0 = đạt chuẩn"),
    ]
    for name, v1, v2, note in rows:
        s1 = "N/A" if v1 is None else str(v1)
        s2 = "N/A" if v2 is None else str(v2)
        lines.append(f"| {name} | `{s1}` | `{s2}` | {note} |")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="LPN vs LVT ADB Emulator Arena")
    parser.add_argument("--out-dir", default="arena_output")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    TMP_APK_DIR.mkdir(parents=True, exist_ok=True)

    aapt2_bin = find_aapt2()
    print(f"[ENV] aapt2={aapt2_bin}", flush=True)
    adb(["wait-for-device"], timeout=120)
    # Wait briefly for full boot completion
    for _ in range(30):
        if adb_shell("getprop sys.boot_completed") == "1":
            break
        time.sleep(2)

    screen_w, screen_h = get_screen_size()
    device_info = {
        "model": adb_shell("getprop ro.product.model"),
        "android_version": adb_shell("getprop ro.build.version.release"),
        "api_level": adb_shell("getprop ro.build.version.sdk"),
        "abilist": adb_shell("getprop ro.product.cpu.abilist"),
        "screen": f"{screen_w}x{screen_h}",
    }
    print(f"[DEVICE] {device_info}", flush=True)

    report: Dict[str, Any] = {
        "timestamp_utc": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
        "device": device_info,
        "downloads": {},
        "apps": {},
    }

    try:
        # 1) Download LPN APK
        lpn_apk = TMP_APK_DIR / "lpn.apk"
        print(f"[DOWNLOAD LPN] {LPN_APK_URL}", flush=True)
        dl_lpn = download_file(LPN_APK_URL, lpn_apk)
        report["downloads"]["lpn"] = dl_lpn
        print(f"[DOWNLOAD LPN] {dl_lpn}", flush=True)

        # 2) Discover & Download LVTField APK dynamically (never commit to git!)
        lvt_urls = discover_lvt_apk_urls()
        print(f"[DISCOVER LVT] Found {len(lvt_urls)} candidate URLs: {lvt_urls}", flush=True)
        lvt_apk = TMP_APK_DIR / "lvt.apk"
        dl_lvt: Dict[str, Any] = {"ok": False, "candidates": lvt_urls, "attempts": [], "reason": "no candidate URL found"}
        for u in lvt_urls:
            if lvt_apk.exists():
                lvt_apk.unlink()
            print(f"[DOWNLOAD LVT] Trying {u}", flush=True)
            att = download_file(u, lvt_apk, timeout=240)
            dl_lvt["attempts"].append(att)
            if att.get("ok"):
                dl_lvt.update({"ok": True, "url": u, "size_bytes": att["size_bytes"], "elapsed_sec": att["elapsed_sec"], "reason": att["reason"]})
                break
        if not dl_lvt.get("ok") and dl_lvt["attempts"]:
            dl_lvt["reason"] = dl_lvt["attempts"][-1].get("reason", "download failed")
        report["downloads"]["lvt"] = dl_lvt
        print(f"[DOWNLOAD LVT] ok={dl_lvt.get('ok')} | reason={dl_lvt.get('reason')}", flush=True)

        # 3) Run benchmark for LPN
        if dl_lpn.get("ok"):
            lpn_info = extract_apk_info(lpn_apk, aapt2_bin)
            report["apps"]["lpn"] = run_single_app_benchmark("lpn", lpn_apk, lpn_info, out_dir, screen_w, screen_h)
        else:
            report["apps"]["lpn"] = {"label": "lpn", "ok": False, "error": dl_lpn.get("reason")}

        # 4) Run benchmark for LVT (if downloaded successfully)
        if dl_lvt.get("ok"):
            lvt_info = extract_apk_info(lvt_apk, aapt2_bin)
            report["apps"]["lvt"] = run_single_app_benchmark("lvt", lvt_apk, lvt_info, out_dir, screen_w, screen_h)
        else:
            report["apps"]["lvt"] = {"label": "lvt", "ok": False, "skipped": True, "error": dl_lvt.get("reason")}

    finally:
        if TMP_APK_DIR.exists():
            shutil.rmtree(TMP_APK_DIR, ignore_errors=True)
            print("[CLEANUP] Deleted /tmp/arena_apks", flush=True)

    (out_dir / "benchmark_results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "benchmark_summary.md").write_text(build_summary_md(report), encoding="utf-8")
    print(f"[DONE] Saved benchmark_results.json & benchmark_summary.md in {out_dir}", flush=True)
    return 0 if report.get("apps", {}).get("lpn", {}).get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
