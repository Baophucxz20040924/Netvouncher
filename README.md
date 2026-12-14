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

**Admin (cuối ngày, chỉ khi chưa bật [đọc trực tiếp FNet](#đọc-trực-tiếp-fnet-không-cần-import-cuối-ngày)):** FNet → Thống kê doanh thu → xuất Excel → `http://localhost:8080/admin` → **FNet / Import** → kiểm tra bản xem trước (đối chiếu tổng tiền hợp lệ với tổng "Tiền nạp hội viên" trên FNet) → **Xác nhận cộng voucher**. Chọn nhầm file thì vào **Lịch sử import → Hoàn tác**.

**Nhân viên quầy:** đăng nhập `/admin` bằng tài khoản nhân viên (Admin tạo trong **Tài khoản nhân viên**). Nhân viên chỉ thấy **Khu nhân viên**: xử lý đơn đổi quà (khách đưa mã `DV-xxxxxx` → giao quà → bấm **Đã giao**) và tra cứu người chơi / reset mật khẩu khi khách quên.

**Quà giờ chơi (nạp tiền vào tài khoản FNet):** trong **Gian hàng**, điền ô **Nạp vào tài khoản FNet (đồng)** cho món đó, ví dụ `10000`. Khi nâng cấp, các món nhóm "Giờ chơi" đặt tên dạng `10k`, `20K` được điền sẵn. Đơn của món này không có nút **Đã giao**: quầy tặng tiền bằng **"Quản lý tặng tiền"** trên FNet, ghi mã `DV-xxxxxx` vào ô ghi chú, và đơn tự chuyển **Đã giao**. Cách cộng dồn khi tặng thiếu hoặc dư giống thưởng tiền vòng quay (xem dưới). Đơn đã được tặng một phần thì không từ chối hay hủy được nữa. Các đơn đặt trước khi nâng cấp vẫn bấm **Đã giao** tay như cũ.

## Đọc trực tiếp FNet (không cần import cuối ngày)

FNet lưu dữ liệu trong MySQL (dịch vụ `MySQL57`, CSDL `fnet`). Khi bật chế độ này, Net Voucher đọc tiền nạp mới mỗi 30 giây bằng một tài khoản MySQL **chỉ có quyền SELECT**, và cộng voucher ngay sau khi khách nạp.

- **Chỉ tính** `paymenttb.PaymentType = 4` (Tiền nạp hội viên, kể cả dòng âm khi trừ lại tiền). Tiền tặng / khuyến mãi (loại 11) và tiền giờ khách vãng lai (loại 30) không tính. Voucher tính trên tiền nạp ròng trong ngày, giống hệt import Excel. **Thứ Hai** (ngày quán tặng tiền nạp x2) chỉ ghi nhận số tiền thực nạp, không cộng voucher; đổi ngày trong **Cài đặt → Ngày KHÔNG cộng voucher**. Đã đối chiếu với 13 ngày dữ liệu thật: số voucher của từng khách khớp tuyệt đối.
- **Tên đăng nhập:** FNet mã hóa tên trong CSDL, nên voucher được cộng theo `UserId` của FNet. Khách mới hiện là *“Hội viên #UserId — chưa xác nhận tên”*; trang **FNet / Import** ghi rõ cần xuất file Thống kê doanh thu của ngày nào. Kéo file đó vào là hệ thống nhận tên (chỉ ghép tên, không cộng voucher).
- **Tự đăng nhập theo máy:** khách mở trang voucher trên máy trạm là vào thẳng tài khoản FNet đang chơi trên máy đó (tra phiên chơi theo IP máy trạm trong `systemlogtb`). Vẫn đăng nhập được bằng tên + mật khẩu như cũ.
- Lần đầu bật, hệ thống chỉ ghi nhớ giao dịch mới nhất của FNet, **không** cộng giao dịch cũ.

Bật lên (trên máy tính tiền, lúc quán vắng, cần tắt FNet khoảng 2 phút):

```powershell
powershell -ExecutionPolicy Bypass -File deploy\fnet-create-readonly-user.ps1   # tạo tài khoản MySQL chỉ đọc, ghi vào config.json
node server\src\cli.ts fnet-check 192.168.100.150                            # kiểm tra kết nối (chỉ đọc), IP là một máy trạm đang có khách
powershell -ExecutionPolicy Bypass -File deploy\update-windows.ps1              # hoặc khởi động lại tác vụ NetVoucher để server đọc config mới
```

Chạy thử rồi chạy thật:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\reset-data.ps1                  # làm trống người chơi / voucher (giữ admin, cài đặt, quà); -All: xóa hết
powershell -ExecutionPolicy Bypass -File deploy\fnet-seed-names.ps1 "D:\thong-ke-2025-2026.xlsx"   # ghép sẵn tên cho mọi hội viên, số dư 0
```

`fnet-seed-names.ps1` nhận một hoặc nhiều file Thống kê doanh thu (xuất khoảng ngày dài nhất FNet cho phép). Tiền nạp trước lúc chạy `reset-data.ps1` không bao giờ được cộng voucher.

## Vòng quay may mắn

- **Khách:** mục **Vòng quay** trên trang voucher, mỗi lượt mặc định 5 voucher. Kết quả do server chọn ngẫu nhiên theo tỉ lệ đã cài; khách chỉ thấy tên các ô, không thấy tỉ lệ.
- **Quầy:** trang admin → **Vòng quay may mắn**. Khách đưa mã `VQ-xxxxxx`; quà tại quầy (nước) thì trao rồi bấm **Đã trao**; thưởng tiền không có nút này, chỉ tự xác nhận từ FNet như dưới đây.
  - Thưởng tiền phải nạp vào FNet bằng **"Quản lý tặng tiền"**, không dùng "Tiền nạp hội viên". Nạp nhầm thì khách được cộng thêm voucher.
  - Gõ mã `VQ-xxxxxx` vào ô ghi chú khi tặng tiền (FNet lưu ở cột `paymenttb.UserNote`). Khoảng 30 giây sau, server tự chuyển lượt đó sang **Đã trao**, không cần bấm.
  - Chỉ tính các lần tặng đúng tài khoản của khách, và mã đó phải là thưởng tiền. Các lần tặng cùng một mã được **cộng dồn**:
    - **Thiếu:** lượt vẫn chờ trao, danh sách hiện "còn thiếu …đ". Tặng thêm phần thiếu, ghi cùng mã; đủ là tự chuyển **Đã trao**.
    - **Đủ:** tự chuyển **Đã trao**.
    - **Dư** (kể cả tặng thêm sau khi đã đủ): vẫn chuyển **Đã trao** vì khách đã nhận đủ, và báo dư bao nhiêu để quầy quyết định có trừ lại không.
  - Một lần tặng có thể ghi nhiều mã; khi đó số tiền phải bằng đúng tổng phần còn thiếu của các mã, nếu không thì không ghi nhận gì (tặng riêng từng mã sẽ được cộng dồn).
  - Tặng nhầm tài khoản, tặng dư, mã không tồn tại hay không phải thưởng tiền thì hiện ở ô "Tặng tiền cần kiểm tra" đầu trang Vòng quay. Khi trừ lại tiền trên FNet, đừng ghi mã VQ trong ghi chú.
- **Hỗ trợ quầy:** mỗi lượt thưởng tiền đang chờ có nút chép mã VQ, chép tên đăng nhập, chép số tiền còn phải tặng, và hiện UserId FNet của khách. Khi có khách trúng thưởng hoặc đơn đổi quà mới, trang quản lý kêu "ting", hiện thông báo góc phải và nhấp nháy tiêu đề tab (tắt/bật ở góc dưới thanh bên: **Âm báo**). Trình duyệt chỉ cho phát tiếng sau khi đã bấm vào trang một lần.
- **Admin:** cùng trang đó có thống kê chi phí và bảng chỉnh tên ô, loại, giá trị, tỉ lệ. Chi phí trung bình mỗi lượt được tính sẵn.
- **Mặc định:**

  | Ô | Tỉ lệ |
  |---|---|
  | Chúc bạn may mắn lần sau | 45% |
  | 2.000đ vào tài khoản | 20% |
  | 5.000đ vào tài khoản | 12% |
  | Nước suối (giá vốn 4.000đ) | 10% |
  | Sting vàng (9.000đ) | 8% |
  | 10.000đ vào tài khoản | 5% |

  Chi phí trung bình khoảng 2.620đ mỗi lượt, tức khoảng 5,2% của 50.000đ tiền nạp tạo ra 5 voucher.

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
