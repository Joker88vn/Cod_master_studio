# COD Master Audio V9

App master nhạc chạy hoàn toàn trên máy (Android, hoặc mở file HTML bằng Chrome/Edge trên máy tính).

- `app/src/main/assets/dsp.js`: xử lý âm thanh, chạy trong Worker. Chuỗi: nối chỗ vỡ tiếng, khử rè theo phổ, EQ, nén, bão hòa, độ rộng, độ to, limiter nhìn trước.
- `app/src/main/assets/app.js`, `app.css`, `index.html`: giao diện.
- `tools/inline.cjs`: gộp thành một file HTML.
- `node tests/mobile-dsp.cjs`: kiểm tra app không tự tạo tiếng rè, giữ đỉnh, file WAV.

Khử rè là xử lý tín hiệu, không phải AI tách giọng: giảm được tiếng rè đã thu sẵn trong file, không xóa được hoàn toàn. LUFS và true peak là số ước tính. Phông chữ Be Vietnam Pro theo giấy phép SIL OFL 1.1.
APK ký bằng khóa debug tạo mới mỗi lần build, nên phải gỡ bản cũ trước khi cài.
