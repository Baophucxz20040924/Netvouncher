# Net Voucher

Web app chạy trong mạng LAN của quán net: cuối ngày admin tải file **Thống kê doanh thu** xuất từ FNet lên, hệ thống tự tạo tài khoản cho hội viên mới và cộng voucher (**10.000đ = 1 voucher, tính lẻ tới 0,01**). Khách đăng nhập để xem voucher và đổi quà; nhân viên quầy xác nhận giao quà.

Mã nguồn mở theo giấy phép [MIT](LICENSE): quán nào dùng FNet cũng có thể cài và sửa theo ý mình.

Tài liệu: [docs/SPEC.md](docs/SPEC.md) (đặc tả) · [docs/PLAN.md](docs/PLAN.md) (kế hoạch).

## Chạy thử trên máy phát triển

Cần Node.js 24 trở lên.

```bash
npm install
npm run build      # build giao diện vào web/dist
npm start          # http://localhost:8080  (dữ liệu nằm trong thư mục data/)
```

- Lần đầu: mở `http://localhost:8080/admin/setup` để tạo tài khoản quản trị.
- Phát triển có tự tải lại: chạy `npm run dev:server` và `npm run dev:web` ở hai cửa sổ, rồi mở `http://localhost:5173`.
- Kiểm thử: `npm test`. Dùng hai file mẫu định dạng FNet trong `server/test/fixtures/` (tên khách là tên giả); bạn cũng có thể import thử hai file này trên giao diện.
- Xem trước kết quả một file mà không ghi gì vào CSDL: `npm run import:dry -- "C:\đường\dẫn\file.xlsx"`.

## Cài lên máy tính tiền

Yêu cầu: **Windows 10/11 64-bit** (Node.js 24 không chạy trên Windows 7/8.1), có Internet lúc cài.

### Cài nhanh bằng git

Mở PowerShell bằng **Run as Administrator** trên máy tính tiền:

1. Cài Node.js (bản LTS, từ 24 trở lên) và Git, rồi **đóng và mở lại** PowerShell (Run as Administrator):
   ```powershell
   winget install -e --id OpenJS.NodeJS.LTS
   winget install -e --id Git.Git
   ```
   Máy không có `winget` thì tải bộ cài từ nodejs.org và git-scm.com.
2. **Cố định IP máy tính tiền** (DHCP reservation trên router, hoặc đặt IP tĩnh trên card mạng). Địa chỉ này sẽ được ghi vào Chrome của máy trạm.
3. Tải mã nguồn và cài:
   ```powershell
   git clone https://github.com/Baophucxz20040924/Netvouncher.git C:\NetVoucher
   cd C:\NetVoucher
   powershell -ExecutionPolicy Bypass -File deploy\setup-windows.ps1
   ```
   `setup-windows.ps1` làm lần lượt: cài thư viện (`npm ci`), build giao diện, **kiểm tra máy** (tự tắt chế độ ngủ, Fast Startup và gỡ luật tường lửa chặn Node.js nếu có; dừng lại nếu còn lỗi phải sửa tay), rồi chạy `install-windows.ps1`: tạo tác vụ `NetVoucher` tự chạy khi bật máy (tài khoản SYSTEM, không cần đăng nhập, tự chạy lại nếu lỗi), mở cổng 8080 chỉ cho mạng LAN, khởi động và in ra địa chỉ cho máy trạm. Đổi cổng: thêm `-Port 8090`.
4. Trên máy tính tiền, mở `http://localhost:8080/admin/setup` để tạo tài khoản quản trị.
5. Tạo cấu hình Chrome cho máy trạm:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\make-client-chrome-reg.ps1
   ```
   Chép `deploy\client-chrome.reg` sang một máy trạm **ở chế độ ghi image**, nhấp đúp để nạp, rồi lưu image. Mở `chrome://policy` để kiểm tra. Từ đó mở Chrome là vào thẳng trang voucher.
6. Trên một máy trạm, mở `http://<IP máy tính tiền>:8080/api/health`: thấy `"ok":true` là xong.

### Cập nhật bản mới

```powershell
cd C:\NetVoucher
powershell -ExecutionPolicy Bypass -File deploy\update-windows.ps1
```

Chỉ `git pull` là **chưa đủ**: server đang chạy vẫn dùng mã cũ cho tới khi khởi động lại, và giao diện phải build lại. `update-windows.ps1` làm trọn: kiểm tra có bản mới không, dừng server, **sao lưu CSDL**, `git pull`, cài thư viện, build giao diện, khởi động lại và kiểm tra server đã chạy. Dữ liệu (`data\`), `config.json` và log không bị đụng tới; CSDL tự nâng cấp khi server khởi động. Nên cập nhật lúc quán vắng vì server dừng khoảng một phút.

### Cài không dùng git

Trên một máy khác chạy `npm install` rồi `npm run build`, chép cả thư mục (kèm `node_modules` và `web/dist`, không cần `data`, `logs`) sang `C:\NetVoucher`, rồi chạy `deploy\precheck-windows.ps1` và `deploy\install-windows.ps1` (Run as Administrator). Cập nhật: chép bản mới đè lên (giữ nguyên `data\` và `config.json`) rồi chạy lại `install-windows.ps1`.

Gỡ cài đặt: `deploy\uninstall-windows.ps1` (dữ liệu trong `data\` được giữ nguyên).

### Kiểm tra máy trước khi cài

`setup-windows.ps1` đã tự chạy bước này. Muốn kiểm tra riêng trước (ví dụ trước khi quyết định dùng máy nào làm máy chủ):

```powershell
powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1              # chỉ đọc
powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1 -Port 8090    # nếu định dùng cổng khác
powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1 -Fix          # tự sửa (cần Run as Administrator)
```

Script báo **[ĐẠT] / [LƯU Ý] / [LỖI]** kèm cách xử lý cho từng mục, và lưu kết quả vào `logs\precheck-<thời điểm>.txt`:

| Nhóm | Kiểm tra |
|---|---|
| Máy tính tiền | Windows 10/11 64-bit, RAM, dung lượng ổ đĩa, thư mục cài (lỗi nếu nằm trong OneDrive), múi giờ, giờ hệ thống, dịch vụ Task Scheduler |
| Nguồn điện | Không tự ngủ / ngủ đông khi cắm điện, Fast Startup đã tắt (*`-Fix` sửa được*) |
| Node.js và bộ cài | Node.js ≥ 24, SQLite có sẵn, đủ mã nguồn, `node_modules` và `web\dist` |
| Mạng LAN và IP | Card mạng chính (lưu ý nếu dùng Wi-Fi), IP tĩnh hay động, IP có bị trùng không, DNS, router có trả lời không; in ra địa chỉ máy trạm sẽ dùng |
| Cổng và tường lửa | Cổng định dùng còn trống không; luật tường lửa **chặn** `node.exe` hoặc chặn cổng (luật chặn được ưu tiên hơn luật cho phép, Windows tự tạo khi ai đó bấm Cancel ở hộp thoại tường lửa); phần mềm tường lửa / diệt virus khác (*`-Fix` gỡ được luật chặn node.exe*) |

## Việc hằng ngày

**Admin (cuối ngày):** FNet → Thống kê doanh thu → xuất Excel → `http://localhost:8080/admin` → **Import cuối ngày** → kiểm tra bản xem trước (đối chiếu tổng tiền hợp lệ với tổng "Tiền nạp hội viên" trên FNet) → **Xác nhận cộng voucher**. Chọn nhầm file thì vào **Lịch sử import → Hoàn tác**.

**Nhân viên quầy:** đăng nhập `/admin` bằng tài khoản nhân viên (Admin tạo trong **Tài khoản nhân viên**). Nhân viên chỉ thấy **Khu nhân viên**: xử lý đơn đổi quà (khách đưa mã `DV-xxxxxx` → giao quà → bấm **Đã giao**) và tra cứu người chơi / reset mật khẩu khi khách quên.

## Sao lưu và khôi phục

- Tự sao lưu vào `data\backups\`: khi bật máy (mỗi ngày một bản) và sau mỗi lần import / hoàn tác; giữ 30 bản gần nhất. Nên chép thư mục này ra USB mỗi tuần.
- Khôi phục: chạy `deploy\uninstall-windows.ps1` → chép bản sao lưu đè lên `data\netvoucher.db` và **xóa** `data\netvoucher.db-wal`, `data\netvoucher.db-shm` (nếu có) → chạy lại `deploy\install-windows.ps1`.

## Cấu trúc mã nguồn

```
server/src/
  import/     đọc Excel FNet, phân loại dòng, tính voucher, xem trước / xác nhận / hoàn tác
  modules/    đăng nhập & phiên, nhật ký voucher, đổi quà, cài đặt, nhật ký thao tác
  routes/     REST API (/api/...)
  db/         SQLite (node:sqlite có sẵn trong Node) + migration
web/src/
  player/     trang người chơi (nền tối)
  admin/      khu quản lý (Admin + Khu nhân viên)
deploy/       script cài đặt cho Windows
```

## Lưu ý dữ liệu

File thống kê thật của quán có tên tài khoản và số điện thoại của khách, **không đưa lên GitHub**:

- Muốn kiểm thử với dữ liệu thật: đặt file vào `server/test/private/fixtures/` và viết test trong `server/test/private/`. Thư mục này đã có trong `.gitignore`; `npm test` tự chạy cả phần này khi thư mục tồn tại.
- File `.xlsx` / `.xls` đặt ở thư mục gốc dự án cũng bị bỏ qua, không bị commit nhầm.
- CSDL (`data/`), log (`logs/`) và `config.json` chỉ nằm trên máy cài đặt.
