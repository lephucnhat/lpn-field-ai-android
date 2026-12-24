# HƯỚNG DẪN ĐÓNG GÓI APK ANDROID `< 15 MB` TRÊN MÂY (KHÔNG CÀI ANDROID STUDIO)

1. Tạo 1 kho GitHub riêng tư (Private Repo) hoặc copy 2 thư mục `native_capacitor\` và `dist_publish\` vào repo build APK.
2. Đặt tệp `native_capacitor\github_actions_build_apk.yml` vào đường dẫn `.github/workflows/build-apk.yml` trong repo đó.
3. Đẩy mã lên nhánh `main` (hoặc bấm **Actions → Build LPN Field AI Android APK → Run workflow** trên GitHub).
4. Chờ ~4 phút, tải artifact **`LPN-Field-AI-V03.apk`** (`< 15 MB`, hỗ trợ đầy đủ GPS nền, Camera, Micro, Wake Lock, rung cảnh báo) cài thẳng lên máy Android đi rừng!

> **Lưu ý an toàn:** Tuyệt đối không copy thư mục `native_capacitor\` vào `dist_publish\field-ai\` để giữ Web-PWA siêu nhẹ trên `https://lephucnhat.vn/field-ai/`.
