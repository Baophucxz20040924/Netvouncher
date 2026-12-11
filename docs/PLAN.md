# Net Voucher — Kế hoạch triển khai (PLAN)

> Phiên bản 0.2 · 10/12/2026 · Đi kèm [SPEC.md](SPEC.md)

---

## 1. Tóm tắt

- **MVP khoảng 11 ngày công** cho một lập trình viên, sau đó chạy thử tại quán một tuần trước khi công bố cho khách.
- **Làm phần rủi ro nhất trước:** đọc Excel, chống cộng trùng và tính voucher là lõi của hệ thống. Phần này được làm và kiểm thử kỹ trước khi làm giao diện.
- **Giai đoạn 2 (marketing)** chỉ bắt đầu sau khi MVP đã chạy ổn định ở quán.

### Tiến độ (11/12/2026)

| Mốc | Trạng thái |
|---|---|
| M1 Khung dự án & CSDL | ✅ Xong |
| M2 Lõi import | ✅ Xong — kiểm chứng với 15 ngày dữ liệu thật (26/11 → 10/12): khớp từng ngày với số tính độc lập; đã xử lý dòng trừ lại tiền nạp (số âm) |
| M3 Xác thực & phân quyền | ✅ Xong — gồm Khu nhân viên |
| M4 API nghiệp vụ | ✅ Xong — 76/76 kiểm thử đạt (gồm các tình huống bỏ nhầm file trùng và thời hạn phiên) |
| M5 Giao diện người chơi | ✅ Bản đầu — cần chủ quán xem thử và góp ý |
| M6 Giao diện quản trị | ✅ Bản đầu — biểu đồ 30 ngày đang là bảng, làm biểu đồ sau |
| M7 Đóng gói & triển khai | 🟡 Đã có script cài Task Scheduler, firewall, cấu hình Chrome và script kiểm tra máy trước khi cài (`precheck-windows.ps1`); chưa chạy trên máy tính tiền thật |
| M8 Cài tại quán & chạy thử | ⏳ Chưa bắt đầu — chờ file ngày có khuyến mãi và kiểm tra máy tính tiền |

## 2. Lộ trình

| Giai đoạn | Mốc | Nội dung | Ước lượng (ngày công) |
|---|---|---|---:|
| 0 | Chuẩn bị | Chốt câu hỏi mở, thu thập file FNet thật, kiểm tra máy tính tiền | 0,5 |
| 1 | M1 | Khung dự án, CSDL, migration | 1 |
| 1 | M2 | Lõi import: đọc Excel, lọc, chống trùng, tính voucher, hoàn tác, kiểm thử | 2 |
| 1 | M3 | Đăng nhập, phiên, phân quyền, khởi tạo admin | 1 |
| 1 | M4 | API nghiệp vụ còn lại: người chơi, gian hàng, đổi quà, báo cáo, cài đặt, nhật ký, sao lưu | 1,5 |
| 1 | M5 | Giao diện người chơi | 1,5 |
| 1 | M6 | Giao diện quản trị | 2 |
| 1 | M7 | Đóng gói, Windows Service, firewall, tài liệu vận hành | 1 |
| 1 | M8 | Cài đặt tại quán và chạy thử | 0,5 + 1 tuần theo dõi |
| | | **Tổng MVP** | **≈ 11** |
| 2 | — | Tính năng marketing (mục 5) | 3–5 |

## 3. Chi tiết từng mốc

### Giai đoạn 0 — Chuẩn bị
- [x] Chốt các câu hỏi chính: chỉ tính tiền nạp, không tính tiền tặng, voucher số thập phân, không mở qua 0h, cài trên máy tính tiền, máy trạm chỉ cấu hình Chrome (SPEC §14.1).
- [x] Có 2 file thống kê thật (09/12 và 10/12/2026).
- [ ] Lấy thêm vài file: một ngày đông khách, một ngày quán chạy khuyến mãi nạp tiền (để xác nhận tiền tặng không lọt vào), một ngày có hoàn tiền / hủy giao dịch nếu có.
- [ ] Trên máy tính tiền: ghi lại phiên bản Windows, IP hiện tại (đã tĩnh chưa), kiểm tra cổng 8080 còn trống, có quyền Administrator, dung lượng ổ đĩa còn trống.
- [ ] Liệt kê 10–15 vật phẩm đầu tiên cho gian hàng kèm giá voucher (xem gợi ý ở mục 6).

**Xong khi:** các câu hỏi mở đã chốt, bộ file mẫu thật đã nằm trong `server/test/fixtures/`.

### M1 — Khung dự án và CSDL
- Monorepo npm workspaces gồm `server/` và `web/`; TypeScript, ESLint, Prettier, Vitest.
- `config.ts` đọc `config.json` (`PORT`, `HOST`, `DATA_DIR`), mặc định cổng 8080.
- Kết nối SQLite (`journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout`), cơ chế migration đánh số; migration đầu tiên tạo toàn bộ bảng ở SPEC §7 và nạp cài đặt mặc định.
- Fastify phục vụ `/api/health` và file tĩnh của `web/dist`.

**Xong khi:** `npm run dev` chạy được; `GET /api/health` trả về trạng thái `ok` và phiên bản CSDL.

### M2 — Lõi import (quan trọng nhất)
- `excel-parser.ts`: dò dòng tiêu đề, ánh xạ cột theo tên, chuẩn hóa ngày / số tiền / tên / Unicode, **đọc tên người dùng dạng chữ** (giữ số 0 đầu của số điện thoại), trả về danh sách dòng cùng lỗi theo từng dòng.
- `row-classifier.ts`: áp quy tắc SPEC §4.3 (chỉ tiền nạp, loại tiền tặng, loại khách vãng lai) và tính fingerprint (kèm thứ tự lặp).
- `voucher-calc.ts`: hàm thuần, không đụng CSDL. Đầu vào là các dòng hợp lệ; đầu ra là kế hoạch cộng theo (người chơi, ngày), tính bằng số nguyên đơn vị 0,01 voucher.
- `import-service.ts`: tạo bản xem trước, commit trong transaction (tính lại trên dữ liệu hiện tại), hủy bản xem trước, hoàn tác lô.
- Kiểm thử bắt buộc:
  - File 09/12 cho đúng SPEC §5.1: 7 dòng hợp lệ, 91.000đ, 9,1 voucher, 6 tài khoản mới, 2 dòng bỏ qua.
  - File 10/12 import sau đó: 31 dòng hợp lệ, 333.000đ, 33,3 voucher, 23 người, 20 tài khoản mới; `RONGDEN07` = 6,4.
  - Tên số điện thoại `0900000001` giữ nguyên số 0; nạp 1.000đ ra đúng 0,1 voucher.
  - Dòng tiền tặng / khuyến mãi (nguồn thu riêng hoặc phương thức có từ khóa) bị loại.
  - Trùng file; trùng dòng; file chồng ngày; hai dòng giống hệt nhau trong cùng một file; hoàn tác một lô rồi import lại.
  - Số tiền dạng chuỗi `27.000`, ngày dạng số Excel, thiếu cột, dòng trống, tên có khoảng trắng hoặc chữ thường.
- Script dòng lệnh `npm run import:dry -- <file>` in ra bản xem trước, tiện thử với file thật.

**Xong khi:** toàn bộ kiểm thử qua, và chạy `import:dry` với các file thật ra kết quả khớp số liệu FNet.

### M3 — Xác thực và phân quyền
- Băm mật khẩu bằng scrypt; bảng `sessions`; cookie `HttpOnly` + `SameSite=Strict`.
- Đăng nhập người chơi (không phân biệt hoa thường), bắt đổi mật khẩu lần đầu. Không tự đăng xuất khi không thao tác (máy trạm reset về image gốc sau mỗi lượt chơi).
- Đăng nhập admin / nhân viên, hai vai trò `ADMIN` và `STAFF`, middleware phân quyền.
- `/admin/setup` chỉ mở từ localhost và chỉ khi chưa có admin.
- Giới hạn số lần đăng nhập sai.

**Xong khi:** có kiểm thử tích hợp cho các luồng đăng nhập, bắt đổi mật khẩu, tài khoản bị khóa, và truy cập sai quyền bị chặn.

### M4 — API nghiệp vụ
- Người chơi: tóm tắt (số voucher, món quà gần nhất chưa đủ, còn thiếu bao nhiêu voucher ≈ bao nhiêu tiền nạp), nhật ký, đơn đổi quà.
- Gian hàng: thêm / sửa, tải ảnh, ẩn / hiện.
- Đổi quà: tạo đơn (transaction kiểm tra số dư, tồn kho và giới hạn đơn chờ), hủy, giao, từ chối.
- Quản lý người chơi: tìm kiếm, chi tiết, reset mật khẩu, khóa / mở, điều chỉnh voucher, tạo thủ công.
- Báo cáo: tổng quan, theo ngày, chi tiết một ngày, xuất CSV.
- Cài đặt, tài khoản nhân viên, nhật ký thao tác (ghi tự động ở mọi thao tác quan trọng).
- Sao lưu tự động: khi service khởi động (tối đa một bản mỗi ngày) và sau mỗi lần import / hoàn tác; giữ 30 bản. Không hẹn giờ ban đêm vì máy tính tiền tắt mỗi tối.

**Xong khi:** có kiểm thử tích hợp cho đổi quà đồng thời (chỉ một đơn thành công), hoàn voucher khi hủy / từ chối, và bất biến "số dư = tổng nhật ký" luôn đúng.

### M5 — Giao diện người chơi
- Đăng nhập, màn hình bắt đổi mật khẩu, trang chủ (số voucher lớn, thanh tiến độ, lần cộng gần nhất, gợi ý quà), lịch sử, cửa hàng, đơn đổi quà.
- Phong cách gaming nền tối; hiệu ứng nhẹ khi có voucher mới; hiển thị tốt trên điện thoại.
- Font, ảnh, thư viện đóng gói sẵn, không cần Internet.

**Xong khi:** dùng thử ổn trên Google Chrome ở độ phân giải máy trạm và trên điện thoại; số voucher lẻ hiển thị đúng kiểu Việt Nam (`6,4`).

### M6 — Giao diện quản trị
- Tổng quan; import 3 bước (tải lên → xem trước → xác nhận); lịch sử, chi tiết lô và hoàn tác; thống kê theo ngày kèm biểu đồ 30 ngày và xuất CSV; người chơi và nhật ký voucher; gian hàng; hàng đợi đơn đổi quà (tự làm mới); cài đặt; nhân viên; nhật ký thao tác.

**Xong khi:** chủ quán tự import một file và xử lý một đơn đổi quà mà không cần ai hướng dẫn.

### M7 — Đóng gói và triển khai
- Thư mục cài đặt trên máy tính tiền (ví dụ `C:\NetVoucher\`) = thư mục dự án đã `npm install` + `npm run build`; tùy chọn đặt `runtime\node.exe` để không phụ thuộc Node cài trên máy. `data\`, `logs\`, `config.json` tạo khi chạy lần đầu và không bị ghi đè khi cập nhật.
- ✅ `deploy\install-windows.ps1`: tạo tác vụ Task Scheduler `NetVoucher` (SYSTEM, khi bật máy, tự chạy lại), mở firewall cổng 8080 cho `LocalSubnet`, khởi động, kiểm tra `/api/health`, in ra địa chỉ truy cập và cảnh báo IP động.
- ✅ `deploy\run-server.ps1`: chạy server, tự khởi động lại, log theo ngày.
- ✅ `deploy\make-client-chrome-reg.ps1`: lấy IP thật của máy tính tiền và cổng, sinh `client-chrome.reg` (chính sách Chrome ở SPEC §10.4) để nạp vào image máy trạm.
- ✅ `deploy\uninstall-windows.ps1`; cập nhật = chép đè + chạy lại script cài.
- ✅ Mã nguồn công khai trên GitHub (MIT), dữ liệu thật để trong `server/test/private/` (không commit). `deploy\setup-windows.ps1` cài bằng một lệnh sau `git clone` (npm ci, build, precheck `-Fix`, install); `deploy\update-windows.ps1` cập nhật bằng một lệnh (sao lưu CSDL, git pull, npm ci, build, khởi động lại, kiểm tra health).
- ✅ `deploy\precheck-windows.ps1`: kiểm tra máy tính tiền **trước khi cài** (Windows 10/11 64-bit, RAM, ổ đĩa, thư mục, múi giờ, Task Scheduler, nguồn điện, Node ≥ 24 + SQLite, bộ cài, IP tĩnh / trùng IP, card mạng, cổng còn trống, luật tường lửa chặn node.exe hoặc chặn cổng, phần mềm tường lửa khác), lưu báo cáo vào `logs\`; `-Fix` tự tắt ngủ / ngủ đông / Fast Startup và gỡ luật chặn node.exe. Đã chạy thử chế độ chỉ đọc trên máy phát triển (cổng trống và cổng bị chương trình khác chiếm); `-Fix` cần quyền Administrator nên sẽ thử trên máy tính tiền.
- ✅ README: cài đặt, việc hằng ngày, sao lưu / khôi phục, cập nhật. Còn thiếu: mục xử lý sự cố thường gặp (bổ sung sau khi chạy thử tại quán).

**Xong khi:** cài được trên một máy Windows sạch chỉ bằng cách chép thư mục và chạy một script; khởi động lại máy thì ứng dụng tự chạy.

### M8 — Cài đặt tại quán và chạy thử
- Cài lên máy tính tiền, xác nhận IP tĩnh, tạo tài khoản admin, nhập các vật phẩm đầu tiên.
- Chạy `client-chrome.reg` trên image máy trạm (chế độ ghi image), lưu image, kiểm tra `chrome://policy` trên một máy trạm.
- Chạy thử một tuần: mỗi tối import file thật, đối chiếu tổng tiền hợp lệ với tổng "Tiền nạp hội viên" trên FNet, ghi lại lỗi và góp ý.
- Chạy đủ 12 tiêu chí nghiệm thu ở SPEC §13.

**Xong khi:** một tuần không có sai lệch voucher và chủ quán đồng ý → công bố chương trình cho khách.

## 4. Quy trình hằng ngày của admin

1. Cuối ngày, trên FNet: mở **Thống kê doanh thu**, chọn ngày, **xuất Excel**.
2. Ngay trên máy tính tiền, mở `http://localhost:8080/admin` → **Import** → chọn file vừa xuất.
3. Xem trước: đối chiếu tổng tiền hợp lệ với tổng "Tiền nạp hội viên" trên FNet; xem danh sách tài khoản mới và các dòng bị bỏ qua.
4. Bấm **Xác nhận cộng voucher**.
5. Xem nhanh các **đơn đổi quà** đang chờ và kiểm lại kho quà.

Nếu lỡ chọn nhầm file: vào **Lịch sử import** → **Hoàn tác** (ghi lý do), rồi import lại file đúng.

## 5. Giai đoạn 2 — Tính năng marketing

Sắp theo hiệu quả ước tính so với công sức:

1. **Bảng xếp hạng tuần / tháng** theo số voucher nhận được, có che bớt tên (`HUU***`; tên là số điện thoại thì che phần giữa, vd. `0905***859`) và cho khách tự tắt hiển thị. Cuối tháng thưởng thêm voucher cho top 3.
2. **Màn hình TV trong quán** (`/tv`): bảng xếp hạng, quà nổi bật, dòng "vừa đổi quà"; tự làm mới, chế độ toàn màn hình.
3. **Ngày / khung giờ x2 voucher**: admin đặt lịch (vd. thứ Hai hằng tuần, 8h–12h), áp dụng khi import dựa theo ngày giờ giao dịch. Rất hợp để kéo khách vào giờ vắng.
4. **Mốc thưởng**: lần nạp đầu tiên; tổng nạp đạt 200k / 500k / 1 triệu → tặng voucher.
5. **Nhắc "sắp đủ"** nổi bật trên trang chủ; quà mới, quà giới hạn số lượng.
6. Banner sự kiện và quà theo mùa (Noel, Tết).

## 6. Gợi ý định giá gian hàng

Mỗi voucher tương ứng với 10.000đ khách đã nạp. Một cách đặt giá dễ tính là chọn **tỉ lệ hoàn** — phần doanh thu quán sẵn sàng trả lại cho khách dưới dạng quà:

```
giá (voucher) = giá bán của món (đ) ÷ (10.000 × tỉ lệ hoàn)
```

Với tỉ lệ hoàn 10%, cứ **1.000đ giá bán = 1 voucher**. Ví dụ:

| Vật phẩm | Giá bán tại quán | Giá voucher (hoàn 10%) |
|---|---:|---:|
| Nước suối | 5.000đ | 5 |
| Sting / Coca | 12.000đ | 12 |
| 1 giờ chơi | theo giá giờ của quán | giá giờ ÷ 1.000 |
| Mì ly | 15.000đ | 15 |
| Combo mì + nước | 25.000đ | 25 |

Các con số trên chỉ để minh họa; chủ quán quyết định theo giá vốn thực tế. Giá quà cho phép số lẻ (vd. 1,5 voucher) nhưng số tròn dễ nhớ hơn với khách. Nên có ít nhất một món đổi được sau 1–2 ngày chơi, để khách sớm thấy chương trình là thật. Theo file ngày 10/12, phần lớn khách nạp 10.000–20.000đ mỗi ngày (1–2 voucher), nên món rẻ nhất ở khoảng 5 voucher là hợp lý.

## 7. Rủi ro và cách giảm

| Rủi ro | Ảnh hưởng | Cách giảm |
|---|---|---|
| Định dạng file FNet khác giữa các phiên bản hoặc thay đổi sau khi cập nhật FNet | Import lỗi hoặc tính sai | Dò cột theo tên; kiểm thử với nhiều file thật; bước xem trước là bắt buộc; liệt kê nguồn thu lạ |
| Admin tải trùng hoặc tải nhầm file | Cộng sai voucher | Chặn theo hash file và fingerprint từng dòng; có hoàn tác |
| Mật khẩu mặc định `1` bị lợi dụng | Mất voucher của khách | Bắt đổi mật khẩu lần đầu; quà nhận tại quầy; nhật ký đầy đủ |
| Khách quên đăng xuất trên máy trạm | Người sau đổi quà thay | Reset máy trạm về image gốc sau mỗi lượt chơi; cookie phiên; tắt lưu mật khẩu trên trình duyệt; quà nhận tại quầy có nhân viên xác nhận |
| Đọc nhầm tên số điện thoại thành số (mất số 0 đầu) | Tạo sai tài khoản, khách không thấy voucher | Luôn đọc cột tên dạng chữ; ô kiểu số bị đánh dấu lỗi thay vì đoán; có kiểm thử riêng |
| Tiền tặng khi nạp lọt vào file | Cộng dư voucher | Chỉ tính "Tiền nạp hội viên"; loại theo từ khóa; xem trước liệt kê mọi nguồn thu / phương thức; kiểm tra với file ngày có khuyến mãi |
| Cấu hình Chrome chưa được lưu vào image | Máy trạm mất trang voucher sau khi khởi động lại | Áp dụng ở chế độ ghi image; kiểm tra `chrome://policy` sau khi khởi động lại |
| Ổ cứng máy tính tiền hỏng | Mất dữ liệu voucher | Sao lưu tự động mỗi ngày và sau mỗi lần import; chép bản sao lưu ra ngoài mỗi tuần |
| Trùng cổng với FNet hoặc phần mềm khác trên máy tính tiền | Ứng dụng không chạy | Kiểm tra cổng trước; cổng chỉnh được trong `config.json` |
| IP máy tính tiền bị đổi | Máy trạm không vào được, phải ghi lại image | DHCP reservation hoặc IP tĩnh **trước** khi ghi image máy trạm |
| Khách không quan tâm | Chương trình không hiệu quả | Có món đổi được sớm; giới thiệu tại quầy; Giai đoạn 2 (bảng xếp hạng, x2 voucher) |
| Quy định pháp luật về chương trình khuyến mại và về người chơi dưới 18 tuổi | Rủi ro tuân thủ | Nhờ người có chuyên môn xem qua trước khi công bố chương trình |

## 8. Checklist trước khi công bố cho khách

- [ ] Toàn bộ 12 tiêu chí nghiệm thu ở SPEC §13 đã đạt.
- [ ] Máy tính tiền có IP tĩnh; tắt / bật lại máy tính tiền thì ứng dụng tự chạy.
- [ ] Image máy trạm đã có cấu hình Chrome; mở Chrome là vào thẳng trang voucher.
- [ ] Firewall chỉ mở cho mạng nội bộ; router không chuyển tiếp cổng ra Internet.
- [ ] Đã đổi mật khẩu admin; tài khoản nhân viên đã được tạo.
- [ ] Sao lưu tự động chạy; đã thử khôi phục từ một bản sao lưu.
- [ ] Gian hàng có ít nhất 8–10 món, có ảnh, có tồn kho.
- [ ] Nhân viên quầy biết cách xử lý đơn đổi quà và hỗ trợ khách quên mật khẩu.
- [ ] Có poster / thông báo tại quầy giới thiệu chương trình và địa chỉ truy cập.
- [ ] Đã chạy thử một tuần với số liệu thật, không có sai lệch.
