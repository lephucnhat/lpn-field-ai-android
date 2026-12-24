@echo off
chcp 65001 >nul
setlocal
set "ROOT=%~dp0"
echo [SYNC] Đồng bộ dist_publish sạch sang Capacitor webDir (0 cài Android Studio trên ổ C:\)...
if not exist "%ROOT%..\dist_publish\index.html" (
    echo [ERROR] Chưa có ..\dist_publish\index.html — hãy chạy 1224_LPN_FieldAI_Package_V11.py trước!
    exit /b 1
)
echo [OK] capacitor.config.json đã trỏ sẵn webDir = "../dist_publish".
echo Đưa 2 thư mục native_capacitor\ và dist_publish\ lên repo GitHub riêng tư rồi chạy Actions: build_lpn_field_apk.yml
