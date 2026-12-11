# Net Voucher — Đặc tả hệ thống (SPEC)

> Phiên bản 0.3 · 11/12/2026 · Trạng thái: đã chốt các câu hỏi chính với chủ quán (xem §14); đã kiểm chứng với 15 ngày dữ liệu thật (§5.4)
> Tài liệu đi kèm: [PLAN.md](PLAN.md) — kế hoạch triển khai

---

## 1. Bối cảnh và mục tiêu

Quán dùng phần mềm **FNet** để quản lý máy và tài khoản hội viên. Cuối mỗi ngày, FNet xuất được file Excel "Thống kê doanh thu". **Net Voucher** là một web app chạy trong mạng LAN của quán, cài trên **máy tính tiền**: admin tải file này lên, hệ thống cộng voucher cho hội viên theo số tiền họ đã nạp, và hội viên dùng voucher để đổi quà.

**Mục tiêu kinh doanh:** tạo động lực để khách quay lại quán thường xuyên hơn. Khách thấy được số voucher đang có (tính lẻ tới 0,1 voucher cho mỗi 1.000đ nạp), thấy còn bao nhiêu tiền nữa là đổi được món quà mình thích.

**Mục tiêu vận hành:**
- Admin xử lý file cuối ngày trong khoảng 2 phút, không cần nhập tay.
- Không bao giờ cộng trùng voucher, kể cả khi lỡ tải cùng một file hai lần.
- Ứng dụng tự chạy khi máy tính tiền bật, có địa chỉ IP cố định trong LAN; Chrome trên máy trạm mở sẵn trang này.

## 2. Phạm vi

### 2.1 Trong phạm vi (MVP)
- Import file thống kê doanh thu FNet (`.xlsx`, `.xls`) → tự tạo tài khoản cho hội viên mới và cộng voucher.
- **Cổng người chơi:** đăng nhập, xem số voucher, tiến độ tới voucher kế tiếp, lịch sử voucher, cửa hàng đổi quà, đơn đổi quà của mình.
- **Cổng quản trị:** import có bước xem trước, lịch sử import và hoàn tác, thống kê voucher theo ngày, nhật ký voucher từng người, quản lý người chơi (reset mật khẩu, khóa, điều chỉnh), quản lý gian hàng, xử lý đơn đổi quà, cài đặt, tài khoản nhân viên, nhật ký thao tác.
- Chạy như Windows Service trên máy tính tiền, tự khởi động cùng Windows, truy cập qua IP tĩnh + cổng cố định.
- File cấu hình Chrome cho image máy trạm (trang khởi động = địa chỉ của web).

### 2.2 Ngoài phạm vi (MVP)
- Truy cập từ Internet (không mở cổng trên router).
- Kết nối trực tiếp vào cơ sở dữ liệu của FNet (có thể xem xét ở giai đoạn sau).
- Tự động nạp giờ chơi vào FNet khi khách đổi quà "giờ chơi" — nhân viên nạp tay.
- Thanh toán online, ứng dụng di động riêng.
- Tính năng marketing nâng cao (bảng xếp hạng, màn hình TV, ngày x2 voucher) → Giai đoạn 2, xem PLAN.

## 3. Vai trò

| Vai trò | Là ai | Quyền chính |
|---|---|---|
| Người chơi (Player) | Hội viên FNet | Xem voucher và lịch sử, đổi quà, hủy đơn đang chờ, đổi mật khẩu |
| Nhân viên (Staff) | Nhân viên đứng quầy | **Khu nhân viên**: xử lý đơn đổi quà (giao / từ chối), tra cứu người chơi, reset mật khẩu cho khách quên mật khẩu |
| Quản trị (Admin) | Chủ quán | Toàn quyền: import, hoàn tác, quản lý người chơi, gian hàng, cài đặt, tài khoản nhân viên |

Admin và nhân viên đăng nhập cùng một trang `/admin`; menu hiển thị theo vai trò: nhân viên chỉ thấy **Khu nhân viên** (Đơn đổi quà, Tra cứu người chơi), Admin thấy thêm khu **Quản trị**. Quyền được kiểm tra ở server, không chỉ ẩn trên giao diện.

Tài khoản người chơi và tài khoản nhân viên/admin nằm ở **hai bảng riêng**, đăng nhập ở **hai trang riêng** (`/login` và `/admin/login`). Nhờ vậy một hội viên FNet có tên `ADMIN` không bao giờ trùng với tài khoản quản trị.

## 4. Dữ liệu đầu vào: file thống kê doanh thu FNet

### 4.1 Cấu trúc thực tế

Phân tích từ hai file xuất từ FNet: ngày 09/12 (9 dòng) và ngày 10/12 (32 dòng). Bản dùng trong kho mã (`server/test/fixtures/`) giữ nguyên định dạng, giờ và số tiền nhưng **tên khách đã được thay bằng tên giả**; các ví dụ trong tài liệu này dùng tên giả đó. Hai file cùng cấu trúc: 1 sheet tên `Revenue`, dòng 1 là tiêu đề, mỗi dòng sau là một giao dịch, sắp xếp từ mới đến cũ.

| Cột | Tiêu đề | Ví dụ | Ghi chú |
|---|---|---|---|
| A | Người dùng | `SAOBANG`, `0900000001`, `MAY-14` | Tên tài khoản FNet (có thể là số điện thoại); khách vãng lai hiện tên máy |
| B | Ngày | `09/12/2026` | Chuỗi `dd/MM/yyyy` |
| C | Thời điểm | `11:07:37` | `HH:mm:ss` |
| D | Nguồn thu | `Tiền nạp hội viên`, `Tiền giờ Khách vãng lai` | |
| E | Số tiền | `10000` | VND |
| F | Phương thức | `Tiền mặt` | |
| G | Nhân viên | `A` | |

**Những điểm rút ra từ file mẫu:**
- Có hai loại dòng: **Tiền nạp hội viên** (khách có tài khoản) và **Tiền giờ Khách vãng lai** (khách không có tài khoản, cột Người dùng là tên máy `MAY-xx`). Chỉ loại thứ nhất được tính voucher.
- Một hội viên có thể nạp nhiều lần trong ngày (ví dụ `CAVOI88` nạp 3 lần × 5.000đ), nên phải cộng dồn theo người.
- Có những lần nạp rất nhỏ (1.000đ, 2.000đ) và số tiền không chia hết cho 10.000đ (12.000đ, 25.000đ). Voucher vì vậy được tính số lẻ (mục 5).
- Một số tên tài khoản là **số điện thoại có số 0 ở đầu** (`0900000001`, `0900000002`). Hệ thống phải đọc cột này dưới dạng chữ, tuyệt đối không chuyển thành số, nếu không sẽ mất số 0 và tạo sai tài khoản.
- Tên file gõ nhầm năm (`2926`) và có thể bị trình duyệt thêm `(1)`. Vì vậy hệ thống **không** dựa vào tên file mà chỉ dùng cột Ngày.
- Cả hai file không có dòng nào là tiền được tặng khi nạp (khuyến mãi). Cột Số tiền của dòng "Tiền nạp hội viên" là tiền khách thực trả.

**Bổ sung sau khi kiểm tra thêm 15 ngày dữ liệu thật** (dữ liệu thật không đưa lên kho mã, xem §5.4; tên trong các ví dụ dưới đây là tên giả):
- Cấu trúc giống hệt hai file mẫu. Chỉ có 2 nguồn thu (`Tiền nạp hội viên`, `Tiền giờ Khách vãng lai`), 1 phương thức (`Tiền mặt`), 1 nhân viên (`A`). **Không có dòng tiền tặng nào.**
- **Có dòng "Tiền nạp hội viên" với số tiền âm** (vd. `-10000`), khoảng một dòng mỗi ngày. Mỗi dòng âm đều đi sau một lần nạp dương của cùng tài khoản trong cùng ngày, cách vài giây đến vài phút. Đây là thao tác **trừ lại tiền nạp** của nhân viên: nạp nhầm tài khoản rồi nạp lại đúng người (`NHAMLAN` −20.000 → `DUNGNGUOI` +20.000), bấm trùng (`BAMTRUNG` +10.000, +10.000, −10.000) hoặc trừ bớt một phần (`TRUBOT` +50.000, −15.000). Xem quy tắc ở §5.3.
- Tên hội viên có thể bắt đầu bằng `MAY` mà không có gạch ngang (vd. `MAY5`): đó là **tài khoản hội viên**, khác với tên máy khách vãng lai `MAY-n`. Mẫu `^MAY-\d+$` phân biệt đúng hai trường hợp này.
- Có tên tài khoản rất ngắn (1–2 ký tự); hệ thống không đặt độ dài tối thiểu cho tên người chơi.
- Tiền giờ khách vãng lai có số lẻ 500đ (`30.500`, `9.500`); tiền nạp hội viên luôn là bội số của 1.000đ.

### 4.2 Quy tắc đọc file
1. Nhận `.xlsx` và `.xls`, tối đa 10 MB. Đọc sheet tên `Revenue` nếu có, nếu không thì sheet đầu tiên.
2. Dò dòng tiêu đề trong 20 dòng đầu bằng cách so tên cột (không phân biệt hoa thường, bỏ khoảng trắng thừa, chuẩn hóa Unicode NFC), **không** dựa vào vị trí cột cố định. Bắt buộc có: Người dùng, Ngày, Thời điểm, Nguồn thu, Số tiền. Không bắt buộc: Phương thức, Nhân viên. Thiếu cột bắt buộc thì từ chối file và báo rõ cột nào thiếu.
3. Bỏ qua dòng trống và dòng tổng cộng (nếu FNet có xuất).
4. Ngày: chấp nhận chuỗi `dd/MM/yyyy` hoặc số ngày kiểu Excel; lưu dạng `yyyy-MM-dd`.
5. Số tiền: chấp nhận số hoặc chuỗi có dấu phân cách (`27.000`, `27,000`, `27.000đ`) → số nguyên VND.
6. Tên người dùng: luôn đọc dạng chữ (giữ số 0 ở đầu); cắt khoảng trắng, chuyển chữ HOA để so khớp; giữ bản gốc để hiển thị. Nếu ô Excel lại là kiểu số (tên toàn chữ số mà mất số 0), dòng đó bị đánh dấu `SKIPPED_INVALID` kèm cảnh báo, không đoán.

### 4.3 Quy tắc lọc dòng

Mỗi dòng sau khi đọc được gán đúng một kết quả:

| Kết quả | Điều kiện | Cộng voucher? |
|---|---|---|
| `COUNTED` | Nguồn thu thuộc danh sách hợp lệ (mặc định chỉ có `Tiền nạp hội viên`), số tiền khác 0, chưa từng được tính. Số tiền âm là **trừ lại tiền nạp** và được trừ vào tổng nạp của người đó (§5.3) | Có (tính trên tiền nạp ròng) |
| `SKIPPED_SOURCE` | Nguồn thu không thuộc danh sách hợp lệ (vd. `Tiền giờ Khách vãng lai`, tiền dịch vụ, tiền khuyến mãi…) | Không |
| `SKIPPED_BONUS` | Là tiền được tặng khi nạp: Nguồn thu hoặc Phương thức chứa từ khóa `tặng`, `khuyến mãi`, `KM`, `thưởng`, `bonus` (danh sách chỉnh được) | Không |
| `SKIPPED_WALKIN` | Tên người dùng khớp mẫu tên máy (mặc định `^MAY-\d+$`) — lớp bảo vệ thứ hai | Không |
| `SKIPPED_INVALID` | Thiếu tên, ngày sai định dạng, số tiền bằng 0 hoặc không đọc được | Không, kèm cảnh báo |
| `SKIPPED_DUPLICATE` | Giao dịch đã được tính ở một lần import trước | Không |

**Chỉ tính tiền nạp thật, không tính tiền được tặng.** Chỉ dòng "Tiền nạp hội viên" được tính, và chỉ lấy đúng cột Số tiền (tiền khách trả). Tiền khuyến mãi khi nạp không bao giờ được tính, dù FNet ghi nó thành nguồn thu riêng (bị loại vì không nằm trong danh sách hợp lệ) hay ghi cùng nguồn thu nhưng khác phương thức (bị loại theo từ khóa).

Danh sách nguồn thu hợp lệ, từ khóa tiền tặng và mẫu tên máy chỉnh được trong Cài đặt. Màn hình xem trước luôn liệt kê **mọi** giá trị "Nguồn thu" và "Phương thức" có trong file, kèm số dòng và tổng tiền, để admin phát hiện kịp nếu FNet có loại dòng mới.

### 4.4 Chống cộng trùng (bắt buộc)

FNet không xuất mã giao dịch, nên hệ thống tự tạo "dấu vân tay" cho từng dòng:

```
fingerprint = SHA-256( username | ngày | giờ | nguồn thu | số tiền | phương thức | nhân viên | thứ tự lặp )
```

`thứ tự lặp` là số thứ tự (1, 2, …) khi trong cùng một file có nhiều dòng giống hệt nhau, để hai giao dịch giống hệt nhau vẫn được tính đủ.

- **Cấp file:** file có SHA-256 trùng với một lô đã cộng → từ chối ngay.
- **Cấp dòng:** dòng có fingerprint đã được tính trong một lô còn hiệu lực → `SKIPPED_DUPLICATE`. Nhờ vậy admin có thể import file chồng ngày (lỡ xuất 2 lần, hoặc xuất cả tuần) mà không bị cộng trùng.
- Ràng buộc được đặt ở cả tầng cơ sở dữ liệu (unique index), không chỉ trong code.

## 5. Quy tắc tính voucher

Tỉ lệ mặc định: **10.000đ = 1 voucher**, và **voucher được tính số lẻ**: nạp 1.000đ được 0,1 voucher, nạp 14.000đ được 1,4 voucher. Tỉ lệ chỉnh được trong Cài đặt; thay đổi chỉ áp dụng cho các lần import sau.

```
voucher_cong = tien_nap_rong_trong_ngay ÷ 10.000     (lấy 2 chữ số thập phân, làm tròn xuống)
tien_nap_rong = tổng các lần nạp − tổng các lần trừ lại (§5.3)
```

**Lưu trữ:** để không bị sai số khi cộng trừ số thập phân, mọi số voucher (số dư, giá quà, nhật ký) được lưu dạng **số nguyên theo đơn vị 0,01 voucher** (1 voucher = 100 đơn vị; với tỉ lệ 10.000đ thì 1 đơn vị = 100đ). Giao diện hiển thị theo kiểu Việt Nam, bỏ số 0 thừa: `9,1`, `0,1`, `2`.

Lý do chọn: khách nạp lẻ (1.000đ, 5.000đ) vẫn thấy voucher tăng ngay, và trang chủ có thể nhắc rất cụ thể: *"Nạp thêm 6.000đ nữa là đổi được Sting!"*

**Thứ tự xử lý:** trong một lô, các dòng `COUNTED` được nhóm theo (người chơi, ngày). Mỗi nhóm tạo một dòng nhật ký voucher. Quán không mở qua 0h nên mỗi file thường chỉ có một ngày; nếu file chứa nhiều ngày, màn hình xem trước sẽ cảnh báo nhưng vẫn xử lý được, và báo cáo theo ngày vẫn đúng.

### 5.1 Kết quả mong đợi với hai file mẫu

**Lô 1 — file ngày 09/12/2026, cơ sở dữ liệu trống:**

| Người dùng | Giao dịch hợp lệ | Tổng tiền | Voucher cộng | Số dư sau | Tài khoản |
|---|---|---:|---:|---:|---|
| SAOBANG | 10.000 + 10.000 | 20.000 | 2 | 2 | Tạo mới |
| MEOMUOP99 | 25.000 | 25.000 | 2,5 | 2,5 | Tạo mới |
| RONGDEN07 | 14.000 | 14.000 | 1,4 | 1,4 | Tạo mới |
| THOTRANG | 10.000 | 10.000 | 1 | 1 | Tạo mới |
| GAUCON12 | 2.000 | 2.000 | 0,2 | 0,2 | Tạo mới |
| CAOXANH | 20.000 | 20.000 | 2 | 2 | Tạo mới |
| **Tổng** | **7 dòng** | **91.000** | **9,1** | | **6 tài khoản mới** |

Bị bỏ qua: `MAY-14` (27.000đ) và `MAY-19` (9.500đ) — tiền giờ khách vãng lai, tổng 36.500đ.

**Lô 2 — file ngày 10/12/2026, import sau lô 1:**

- 32 dòng: 31 dòng hợp lệ, 1 dòng bỏ qua (`MAY-27`, tiền giờ khách vãng lai, 36.000đ).
- Tổng tiền hợp lệ **333.000đ** → **33,3 voucher**, cộng cho **23 người**, trong đó **20 tài khoản mới**.
- 3 người đã có từ lô 1 được cộng tiếp:

| Người dùng | Số dư trước | Nạp ngày 10/12 | Voucher cộng | Số dư sau |
|---|---:|---:|---:|---:|
| RONGDEN07 | 1,4 | 50.000 | 5 | 6,4 |
| GAUCON12 | 0,2 | 20.000 | 2 | 2,2 |
| SAOBANG | 2 | 10.000 | 1 | 3 |

- Một số tài khoản mới đáng chú ý: `0900000001` và `0900000002` (nạp 1.000đ → 0,1 voucher, giữ nguyên số 0 ở đầu); `SONGSAO12` nạp 3 lần 2.000 + 10.000 + 10.000 → 2,2 voucher; `DAIBANG5` nạp 3 lần → 2 voucher.

### 5.2 Hoàn tác một lô import

Admin có thể hoàn tác một lô đã cộng (vd. lỡ chọn nhầm file). Hệ thống **không xóa** dữ liệu mà ghi các dòng nhật ký ngược (`IMPORT_ROLLBACK`), trừ đúng số voucher lô đó đã cộng cho từng người.

- Các dòng của lô được đánh dấu hết hiệu lực, nên sau đó vẫn import lại đúng file được.
- Tài khoản đã tạo bởi lô được giữ lại.
- Nếu người chơi đã tiêu voucher, số dư có thể âm. Màn hình xác nhận hoàn tác liệt kê trước những người sẽ bị âm. Số dư âm hiển thị màu đỏ và không đổi quà được cho tới khi dương lại.

### 5.3 Dòng trừ lại tiền nạp (số tiền âm)

FNet ghi việc trừ lại tiền nạp thành một dòng "Tiền nạp hội viên" có số tiền âm. Quy tắc:

1. Voucher được tính trên **tiền nạp ròng** của mỗi người trong mỗi ngày: cộng các lần nạp, trừ các lần trừ lại.
2. Ngày nào tiền ròng bằng 0 (nạp rồi bị trừ lại hết) thì không ghi gì cho người đó. Nếu người đó chưa có tài khoản thì **không tạo tài khoản** (vd. `NHAMLAN` bị nạp nhầm rồi trừ lại).
3. **Số lần nạp** không tính lần nạp đã bị trừ lại đúng bằng số tiền đó (vd. `BAMTRUNG` bấm trùng: 2 dòng +10.000 và 1 dòng −10.000 → 1 lần nạp, 1 voucher).
4. Nếu dòng trừ lại nằm ở một lô import sau lô đã cộng voucher (import giữa ngày rồi import lại cuối ngày, hoặc hoàn tiền của ngày trước), hệ thống **trừ voucher** tương ứng. Việc trừ **không bao giờ làm số dư âm**: nếu khách đã tiêu voucher, chỉ trừ về 0, phần thiếu được ghi vào nhật ký và hiện cảnh báo ở màn hình xem trước để admin quyết định.
5. Màn hình xem trước liệt kê mọi dòng trừ lại (tên, số tiền, giờ) và những người không được cộng vì tiền đã bị trừ lại hết, để chủ quán đối chiếu thao tác của nhân viên.

### 5.4 Kiểm chứng với dữ liệu thật

Hệ thống đã được kiểm tra với 15 ngày dữ liệu FNet thật của một quán: số liệu từng ngày được tính độc lập bằng một script riêng đọc thẳng file Excel, rồi so với kết quả khi import lần lượt từng file qua API. Tất cả khớp (tiền nạp ròng, voucher, số người được cộng, tài khoản mới). Nếu bỏ qua dòng trừ lại như bản đầu, hệ thống sẽ cộng dư voucher và tạo thừa tài khoản cho những lần nạp nhầm.

Dữ liệu thật có tên và số điện thoại của khách nên **không đưa lên kho mã**. Nó cùng bài kiểm tra tương ứng nằm trong `server/test/private/` (đã có trong `.gitignore`); `npm test` tự chạy cả phần này nếu thư mục tồn tại.

## 6. Chức năng chi tiết

### 6.1 Người chơi

**P1. Đăng nhập** — `/login`
- Tên đăng nhập là tên tài khoản FNet, không phân biệt hoa thường.
- Tài khoản mới tạo hoặc vừa được reset có mật khẩu mặc định `1`.
- Đăng nhập bằng mật khẩu mặc định → **bắt buộc đổi mật khẩu** ngay (tối thiểu 4 ký tự, khác `1`) trước khi dùng chức năng khác. Đây là đề xuất, có thể tắt trong Cài đặt.
- Sai 5 lần liên tiếp trong 10 phút → tạm khóa đăng nhập tài khoản đó 5 phút.
- Tài khoản bị khóa → thông báo "Tài khoản đang bị khóa, vui lòng liên hệ quầy".

**P2. Trang chủ** — `/`
- Số voucher hiện có (vd. `6,4`), hiển thị to và nổi bật.
- Thanh tiến độ tới món quà gần nhất chưa đủ: "Còn thiếu 0,6 voucher — nạp thêm 6.000đ nữa là đổi được Sting!".
- Lần cộng gần nhất: "Ngày 10/12 bạn nạp 50.000đ, nhận +5 voucher 🎉".
- Gợi ý quà: các món đổi được ngay, và 2–3 món sắp đủ.
- Banner thông báo của quán (admin soạn trong Cài đặt).

**P3. Lịch sử voucher** — `/lich-su`
- Danh sách nhật ký: ngày, loại (Nạp tiền / Đổi quà / Hoàn quà / Điều chỉnh / Hoàn tác), tiền nạp, voucher +/−, số dư sau. Phân trang 20 dòng.

**P4. Cửa hàng đổi quà** — `/cua-hang`
- Lưới vật phẩm: ảnh, tên, mô tả ngắn, giá voucher, còn hàng / hết hàng, lọc theo danh mục.
- Món đủ voucher có nút "Đổi ngay"; món chưa đủ có nút mờ kèm "Thiếu 0,6 voucher (≈ nạp 6.000đ)".
- Đổi quà: chọn số lượng → xác nhận → hệ thống **trừ voucher và giữ hàng ngay**, tạo đơn trạng thái *Chờ nhận* với mã đơn (vd. `DV-000123`). Màn hình hiện: "Đưa mã DV-000123 cho nhân viên quầy để nhận quà".
- Mỗi người tối đa 3 đơn đang chờ (chỉnh được).

**P5. Đơn đổi quà của tôi** — `/don-doi-qua`
- Danh sách đơn và trạng thái: Chờ nhận / Đã nhận / Đã hủy / Bị từ chối (kèm lý do).
- Đơn *Chờ nhận* có nút Hủy → hoàn voucher và trả hàng về kho.

**P6. Đổi mật khẩu** — `/doi-mat-khau`. Nút **Đăng xuất** luôn hiện trên thanh trên cùng.

**Phiên đăng nhập trên máy trạm dùng chung:** dùng cookie phiên (không lưu lâu dài), **không tự đăng xuất khi không thao tác** (chủ quán chốt 11/12/2026): khách chơi xong, máy trạm được reset về image gốc nên Chrome mất hết cookie; đóng Chrome cũng mất phiên. Vẫn có nút Đăng xuất. Phía server, phiên người chơi chỉ hết hạn sau 24 giờ để dọn dữ liệu cũ.

### 6.2 Admin và nhân viên

**A1. Đăng nhập** — `/admin/login`. Lần chạy đầu tiên, khi chưa có tài khoản admin nào, trang `/admin/setup` cho phép tạo admin đầu tiên. Trang này chỉ mở được từ chính máy tính tiền (`127.0.0.1`).

**A2. Tổng quan** — `/admin`
- Hôm nay và hôm qua: tiền nạp hợp lệ, voucher đã cộng, số người được cộng, tài khoản mới, voucher đã đổi.
- Số đơn đổi quà đang chờ (bấm vào để xử lý).
- Lần import gần nhất (ngày, người làm); cảnh báo nếu ngày hôm qua chưa được import.
- Biểu đồ voucher cộng / voucher đổi trong 30 ngày.

**A3. Import cuối ngày** — `/admin/import`, gồm 3 bước:
1. **Tải file lên:** kéo-thả hoặc chọn file. Hệ thống đọc, kiểm tra và tạo lô ở trạng thái `PREVIEW`. Chưa có gì thay đổi với tài khoản người chơi.
2. **Xem trước:**
   - Tóm tắt: khoảng ngày trong file, tổng số dòng, số dòng hợp lệ, số dòng bỏ qua theo từng lý do, tổng tiền hợp lệ, tổng voucher sẽ cộng, số người được cộng, số tài khoản sẽ tạo mới.
   - Bảng theo người chơi: tên, có phải tài khoản mới không, số lần nạp, tiền nạp trong file, số dư cũ, voucher cộng, số dư mới.
   - Bảng các dòng bị bỏ qua kèm lý do.
   - Bảng các giá trị "Nguồn thu" và "Phương thức" có trong file (số dòng, tổng tiền, có được tính không).
   - Cảnh báo: file trùng (chặn luôn), ngày trong file đã từng được import (sẽ tự lọc trùng), file có nhiều hơn một ngày, có dòng lỗi, có nguồn thu / phương thức lạ.
3. **Xác nhận cộng voucher:** chạy trọn trong một transaction — tính lại trên dữ liệu hiện tại, tạo tài khoản mới, ghi nhật ký, cập nhật số dư, đánh dấu lô `COMMITTED`. Có lỗi bất kỳ thì không thay đổi gì. Hoặc chọn **Hủy** → lô chuyển `DISCARDED`.

File gốc được lưu lại trong `data\uploads\imports\` để đối chiếu về sau.

**A4. Lịch sử import** — `/admin/imports`
- Danh sách lô: thời điểm, tên file, người import, khoảng ngày, số dòng hợp lệ / bỏ qua, tổng tiền, tổng voucher, số tài khoản mới, trạng thái.
- Chi tiết lô: toàn bộ dòng của file với kết quả từng dòng, và danh sách người được cộng.
- Nút **Hoàn tác** (chỉ Admin, bắt buộc nhập lý do, có màn hình xác nhận như mục 5.2).

**A5. Thống kê theo ngày** — `/admin/thong-ke`
- Bảng theo ngày (lọc theo khoảng ngày): tiền nạp hợp lệ, **tổng voucher được cộng**, số người được cộng, tài khoản mới, voucher đã đổi (không tính đơn đã hủy / bị từ chối), số đơn đổi.
- Bấm vào một ngày → danh sách từng người được cộng trong ngày đó (tên, tiền, voucher).
- Xuất CSV.
- "Ngày" ở đây là ngày giao dịch trong file FNet, không phải ngày bấm import.

**A6. Quản lý người chơi** — `/admin/users`
- Tìm theo tên. Cột: tên, số voucher, tổng tiền đã nạp, tổng voucher đã nhận, ngày tạo, lần đăng nhập cuối, trạng thái.
- Chi tiết người chơi: thông tin, toàn bộ **nhật ký voucher** (mỗi lần được cộng: ngày, lô import, số tiền, voucher, số dư sau), và các đơn đổi quà.
- Thao tác:
  - **Reset mật khẩu** → về mật khẩu mặc định `1`, bắt đổi khi đăng nhập lại, đăng xuất mọi phiên đang mở của người đó.
  - **Khóa / mở khóa** tài khoản. Tài khoản bị khóa vẫn được cộng voucher từ import, chỉ không đăng nhập được.
  - **Điều chỉnh voucher** cộng/trừ kèm lý do bắt buộc (bù sai sót, thưởng sự kiện).
  - **Tạo tài khoản thủ công** (tên phải đúng tên trong FNet).
- Nhân viên (Staff) được xem và **reset mật khẩu** (khách quên mật khẩu đến quầy, nhân viên nhận diện rồi reset); khóa, điều chỉnh, tạo tài khoản chỉ Admin.

**A7. Quản lý gian hàng** — `/admin/gian-hang`
- Thêm / sửa vật phẩm: tên, mô tả, ảnh (jpg/png/webp, tối đa 2 MB), giá (voucher, cho phép số lẻ tới 2 chữ số, tối thiểu 0,1; khuyến nghị dùng số tròn cho dễ nhớ), tồn kho (để trống = không giới hạn), danh mục (Đồ uống, Đồ ăn, Giờ chơi, Quà tặng — danh sách chỉnh được), thứ tự hiển thị, đang bán / ẩn.
- Vật phẩm đã có đơn thì không xóa hẳn, chỉ ẩn.
- Đổi giá không ảnh hưởng đơn cũ (mỗi đơn lưu tên và giá tại thời điểm đổi).

**A8. Đơn đổi quà** — `/admin/don-doi-qua` (Admin và Staff)
- Mặc định hiện đơn *Chờ nhận*; tìm theo mã đơn hoặc tên người chơi; tự làm mới mỗi 30 giây.
- **Đã giao** → `FULFILLED`, ghi người giao và thời điểm.
- **Từ chối** (nhập lý do) → `REJECTED`, hoàn voucher, trả hàng về kho.

**A9. Cài đặt** — `/admin/cai-dat` (chỉ Admin)

| Cài đặt | Mặc định |
|---|---|
| Số tiền cho 1 voucher | 10.000đ (voucher tính lẻ tới 0,01) |
| Nguồn thu được tính voucher | chỉ `Tiền nạp hội viên` |
| Từ khóa nhận diện tiền tặng (loại trừ) | `tặng`, `khuyến mãi`, `KM`, `thưởng`, `bonus` |
| Mẫu tên máy khách vãng lai | `^MAY-\d+$` |
| Mật khẩu mặc định | `1` |
| Bắt đổi mật khẩu lần đầu | Bật |
| Số đơn chờ tối đa mỗi người | 3 |
| Mở cửa hàng đổi quà | Bật |
| Tên quán, banner thông báo | (trống) |

**A10. Tài khoản nhân viên** — `/admin/nhan-vien` (chỉ Admin): tạo, đổi vai trò, khóa, reset mật khẩu.

**A11. Nhật ký thao tác** — `/admin/nhat-ky` (chỉ Admin): mọi thao tác quan trọng (import, hoàn tác, reset mật khẩu, khóa, điều chỉnh voucher, sửa gian hàng, xử lý đơn, đổi cài đặt) — ai làm, lúc nào, từ IP nào.

## 7. Mô hình dữ liệu (SQLite)

Quy ước: tiền lưu số nguyên VND; **voucher lưu số nguyên theo đơn vị 0,01 voucher** (cột có hậu tố `_x100`, vd. `640` = 6,4 voucher); thời gian lưu ISO-8601 theo giờ Việt Nam (Asia/Ho_Chi_Minh); không xóa cứng dữ liệu nghiệp vụ.

**`players`** — người chơi

| Cột | Kiểu | Ghi chú |
|---|---|---|
| id | INTEGER PK | |
| username | TEXT UNIQUE | chữ HOA, đã chuẩn hóa; luôn là chữ (giữ số 0 đầu của số điện thoại) |
| display_name | TEXT | tên gốc trong FNet |
| password_hash | TEXT NULL | scrypt + salt; **NULL = đang dùng mật khẩu mặc định** trong Cài đặt (tạo mới / reset không cần băm) |
| must_change_password | INTEGER 0/1 | |
| status | TEXT | `ACTIVE` / `LOCKED` |
| balance_x100 | INTEGER | số voucher hiện có × 100 (bản cache của tổng nhật ký) |
| lifetime_topup_vnd | INTEGER | tổng tiền nạp hợp lệ |
| lifetime_vouchers_x100 | INTEGER | tổng voucher từng nhận × 100 |
| created_via | TEXT | `IMPORT` / `MANUAL` |
| created_batch_id | INTEGER NULL | lô import đã tạo tài khoản |
| created_at, last_login_at, password_changed_at | TEXT | |

**`voucher_ledger`** — nhật ký voucher, là nguồn sự thật cho số dư

| Cột | Ghi chú |
|---|---|
| id, player_id | |
| type | `IMPORT_EARN`, `IMPORT_ROLLBACK`, `REDEEM`, `REDEEM_REFUND`, `ADJUST` |
| delta_x100 | số voucher +/− × 100 |
| amount_vnd | tiền nạp hợp lệ (với loại import) |
| topup_count | số lần nạp được gộp (với loại import) |
| balance_after_x100 | số dư voucher sau thao tác × 100 |
| business_date | ngày giao dịch trong file (với loại import) |
| batch_id, redemption_id | tham chiếu |
| note | lý do (bắt buộc với `ADJUST`) |
| actor_type, actor_id, created_at | ai tạo, lúc nào |

Bất biến: `players.balance_x100 = SUM(voucher_ledger.delta_x100)` của người đó. Kiểm tra lúc khởi động và có công cụ đối soát trong trang admin.

**`import_batches`** — lô import
`id, file_name, file_sha256, file_path, status (PREVIEW / COMMITTED / DISCARDED / ROLLED_BACK), date_from, date_to, rows_total, rows_counted, rows_skipped, total_vnd, total_vouchers_x100, players_credited, players_created, vnd_per_voucher, uploaded_by, uploaded_at, committed_by, committed_at, rolled_back_by, rolled_back_at, rollback_reason`
Unique index một phần: `file_sha256 WHERE status = 'COMMITTED'`.

**`import_rows`** — từng dòng của file
`id, batch_id, row_number, username_raw, username, txn_date, txn_time, source, amount_vnd, method, staff_name, fingerprint, result, skip_reason, player_id, is_active` (`is_active = 1` khi lô đã cộng và chưa hoàn tác).
Unique index một phần: `fingerprint WHERE result = 'COUNTED' AND is_active = 1`.

**`shop_items`**: `id, name, description, image_path, category, price_x100, stock (NULL = không giới hạn), is_active, sort_order, created_at, updated_at`.

**`redemptions`**: `id, code (DV-000123), player_id, item_id, item_name, unit_price_x100, quantity, total_x100, status (PENDING / FULFILLED / CANCELLED / REJECTED), reason, created_at, handled_by, handled_at`.

**`staff_accounts`**: `id, username UNIQUE, display_name, password_hash, role (ADMIN / STAFF), must_change_password, is_active, created_at, last_login_at`.

**`sessions`**: `id (lưu dạng hash của token ngẫu nhiên 256-bit), account_type (PLAYER / STAFF), account_id, created_at, last_seen_at, expires_at, ip, user_agent`.

**`audit_logs`**: `id, actor_type, actor_id, action, target_type, target_id, details (JSON), ip, created_at`.

**`settings`**: `key PK, value (JSON), updated_by, updated_at`.

**Giao dịch nguyên tử:** commit import, đổi quà, hủy / từ chối đơn, hoàn tác và điều chỉnh đều chạy trong một transaction SQLite: kiểm tra điều kiện → ghi nhật ký → cập nhật số dư / tồn kho. Không thể đổi quà khi số dư không đủ, kể cả khi bấm hai lần cùng lúc.

## 8. API (REST, JSON)

Tiền tố `/api`. Phiên đăng nhập bằng cookie `HttpOnly`. Lỗi trả về dạng `{ "error": { "code": "...", "message": "..." } }`, `message` bằng tiếng Việt.

| Nhóm | Endpoint | Quyền |
|---|---|---|
| Hệ thống | `GET /health` | Công khai |
| Đăng nhập người chơi | `POST /auth/login`, `POST /auth/logout`, `GET /me`, `POST /me/password` | Player |
| Người chơi | `GET /me/summary`, `GET /me/ledger`, `GET /me/redemptions` | Player |
| Cửa hàng | `GET /shop/items`, `POST /redemptions`, `POST /redemptions/:id/cancel` | Player |
| Đăng nhập quản trị | `POST /admin/auth/login`, `POST /admin/auth/logout`, `GET /admin/me`, `POST /admin/me/password` | Staff / Admin |
| Khởi tạo | `POST /admin/setup` | Chỉ từ localhost, chỉ khi chưa có admin |
| Import | `POST /admin/imports` (multipart, tạo bản xem trước), `GET /admin/imports`, `GET /admin/imports/:id`, `POST /admin/imports/:id/commit`, `POST /admin/imports/:id/discard`, `POST /admin/imports/:id/rollback` | Admin |
| Báo cáo | `GET /admin/reports/overview`, `GET /admin/reports/daily?from&to`, `GET /admin/reports/daily/:date`, `GET /admin/reports/daily.csv` | Admin |
| Quản lý người chơi | `GET /admin/players?q&page`, `GET /admin/players/:id`, `GET /admin/players/:id/ledger`, `POST /admin/players`, `POST /admin/players/:id/reset-password`, `POST /admin/players/:id/lock`, `POST /admin/players/:id/unlock`, `POST /admin/players/:id/adjust` | Xem + reset mật khẩu: Staff; thao tác khác: Admin |
| Gian hàng | `GET /admin/shop/items`, `POST /admin/shop/items`, `PUT /admin/shop/items/:id`, `POST /admin/shop/items/:id/image` | Admin |
| Đơn đổi quà | `GET /admin/redemptions?status&q`, `POST /admin/redemptions/:id/fulfill`, `POST /admin/redemptions/:id/reject` | Staff / Admin |
| Cài đặt | `GET /admin/settings`, `PUT /admin/settings` | Admin |
| Nhân viên | `GET /admin/staff`, `POST /admin/staff`, `PUT /admin/staff/:id`, `POST /admin/staff/:id/reset-password` | Admin |
| Nhật ký thao tác | `GET /admin/audit` | Admin |

## 9. Kiến trúc và công nghệ

```
 Máy trạm (Google Chrome,                      Máy tính tiền (Windows, IP tĩnh)
   trang khởi động = web voucher)     ──HTTP──▶  Windows Service "NetVoucher"  (tự chạy khi bật máy)
 Điện thoại khách qua Wi-Fi của quán
                                                   └─ Node.js + Fastify, cổng 8080
                                                        ├─ /api/*  → REST API
                                                        └─ /*      → giao diện React đã build sẵn
                                                   C:\NetVoucher\data\
                                                        ├─ netvoucher.db      (SQLite, chế độ WAL)
                                                        ├─ uploads\imports\   (file Excel gốc)
                                                        ├─ uploads\items\     (ảnh vật phẩm)
                                                        └─ backups\           (sao lưu tự động)

 Admin: FNet ── xuất Excel ──▶ tải lên /admin/import
```

| Thành phần | Lựa chọn | Lý do |
|---|---|---|
| Runtime | Node.js 24 LTS (cài trên máy, hoặc đóng gói kèm `runtime\node.exe`); chạy TypeScript trực tiếp, server không cần bước build | Một tiến trình, nhẹ, không làm chậm FNet |
| Backend | TypeScript + Fastify; zod để kiểm tra dữ liệu vào | Nhanh, ít phụ thuộc, có sẵn plugin static / multipart / cookie |
| Cơ sở dữ liệu | SQLite qua `node:sqlite` có sẵn trong Node 24 | Không cần cài server CSDL, **không có module native phải biên dịch**; transaction đồng bộ, dễ viết đúng; sao lưu chỉ là chép file |
| Đọc Excel | SheetJS CE 0.20.3, cài từ `cdn.sheetjs.com` (không dùng bản cũ trên npm vì có lỗ hổng đã biết) | Đọc được cả `.xlsx` và `.xls` |
| Mật khẩu | `scrypt` có sẵn trong `node:crypto` | Không cần thêm module native |
| Frontend | React + Vite + TypeScript + Tailwind CSS + React Router | Build ra file tĩnh; backend phục vụ trên cùng một cổng |
| Kiểm thử | `node:test` có sẵn (đơn vị + tích hợp), dùng 2 file FNet thật làm fixture | |
| Chạy nền | Task Scheduler của Windows (tài khoản SYSTEM, kích hoạt khi bật máy) + `deploy\run-server.ps1` tự khởi động lại | Có sẵn trong Windows, không cần tải công cụ ngoài |

**Cấu trúc mã nguồn dự kiến:**

```
Net-vouncher/
├─ docs/               SPEC.md, PLAN.md, VAN-HANH.md
├─ server/
│  ├─ src/
│  │  ├─ index.ts, config.ts
│  │  ├─ db/           migrations/, connection.ts
│  │  ├─ import/       excel-parser.ts, row-classifier.ts, voucher-calc.ts, import-service.ts
│  │  ├─ modules/      auth, players, ledger, shop, redemptions, reports, settings, staff, audit
│  │  └─ jobs/         backup.ts
│  └─ test/            fixtures/ (file FNet mẫu), *.test.ts
├─ web/src/
│  ├─ player/          các trang người chơi
│  └─ admin/           các trang quản trị
└─ deploy/             install-windows.ps1, run-server.ps1, uninstall-windows.ps1, make-client-chrome-reg.ps1
```

## 10. Triển khai trong LAN

Ứng dụng được cài trên **máy tính tiền** (máy đang chạy FNet ở quầy). Máy trạm chỉ cần Google Chrome, mở sẵn địa chỉ của web. Máy tính tiền bật thì khách vào được web; máy tính tiền tắt thì trang không tải được — đây là hành vi mong muốn.

### 10.1 Địa chỉ cố định (bắt buộc)
- Địa chỉ của web sẽ được ghi cứng vào image Chrome của máy trạm, nên máy tính tiền **phải có IP không bao giờ đổi**.
- Máy tính tiền chạy FNet thường **đã có** IP tĩnh vì các máy trạm FNet kết nối tới nó — kiểm tra bằng `ipconfig`; nếu đã tĩnh thì dùng luôn.
- Nếu chưa: tốt nhất là đặt **DHCP reservation** trên router theo địa chỉ MAC của máy tính tiền; hoặc đặt IP tĩnh trực tiếp trên card mạng, nằm ngoài dải DHCP của router.
- Địa chỉ truy cập, ví dụ: **`http://192.168.1.10:8080`** (IP thật tùy theo mạng của quán). Nếu cổng 80 còn trống thì có thể dùng cổng 80 để địa chỉ ngắn hơn (`http://192.168.1.10`).

### 10.2 Cổng và tường lửa
- Mặc định cổng **8080**, lắng nghe trên `0.0.0.0`, cấu hình trong `C:\NetVoucher\config.json`. Kiểm tra trước cổng còn trống (FNet cũng dùng một số cổng): `netstat -ano | findstr :8080`.
- Mở cổng trên Windows Firewall, chỉ cho mạng nội bộ:
  ```powershell
  New-NetFirewallRule -DisplayName "NetVoucher 8080" -Direction Inbound -Protocol TCP `
    -LocalPort 8080 -Action Allow -Profile Private -RemoteAddress LocalSubnet
  ```
  Card mạng của máy tính tiền cần ở profile **Private** (kiểm tra bằng `Get-NetConnectionProfile`).
- **Không** mở (port forward) cổng này trên router ra Internet.

### 10.3 Tự khởi động cùng máy tính tiền
- Đăng ký tác vụ **Task Scheduler** tên `NetVoucher`, kích hoạt **khi bật máy**, chạy bằng tài khoản **SYSTEM**: chạy ngay khi Windows bật, không cần ai đăng nhập hay mở gì thêm.
- `deploy\run-server.ps1` chạy server và tự chạy lại sau 5 giây nếu tiến trình dừng; Task Scheduler cũng tự chạy lại tác vụ nếu lỗi. Log mỗi lần chạy ghi ra `logs\`, tự xóa log cũ hơn 30 ngày.
- SQLite ở chế độ WAL nên kể cả tắt máy hay mất điện đột ngột cũng không hỏng dữ liệu đã ghi.
- Script `deploy\install-windows.ps1` làm trọn: kiểm tra Node ≥ 24 và bản build, tạo `config.json`, kiểm tra cổng trống, đăng ký tác vụ, mở firewall, khởi động, gọi `/api/health` để xác nhận, rồi in ra địa chỉ truy cập (kèm cảnh báo nếu IP đang là DHCP).
- Tùy chọn: thêm shortcut `http://localhost:8080/admin` vào thư mục Startup của Windows trên máy tính tiền, để trang quản trị tự mở khi đăng nhập.
- Máy tính tiền **không được tự ngủ / ngủ đông khi cắm điện**, và nên tắt Fast Startup để mỗi lần bật máy là một lần khởi động sạch.
- Trước khi cài, chạy `deploy\precheck-windows.ps1` để kiểm tra máy tính tiền có đủ điều kiện ở mục 10.1 → 10.3 không (kể cả luật tường lửa chặn `node.exe` mà Windows tự tạo khi ai đó bấm Cancel ở hộp thoại tường lửa); `-Fix` tự sửa được phần nguồn điện và luật chặn. Xem README.

### 10.4 Máy trạm: Google Chrome trong image
Máy trạm chỉ cần ghi lại image một lần với cấu hình Chrome sau (dùng chính sách của Chrome để không bị khách đổi và vẫn giữ sau khi khởi động lại):

```reg
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome]
"RestoreOnStartup"=dword:00000004
"HomepageLocation"="http://192.168.1.10:8080"
"HomepageIsNewTabPage"=dword:00000000
"ShowHomeButton"=dword:00000001
"PasswordManagerEnabled"=dword:00000000

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\RestoreOnStartupURLs]
"1"="http://192.168.1.10:8080"
```

- `RestoreOnStartup = 4` + `RestoreOnStartupURLs`: mở Chrome là vào thẳng trang voucher. Có thể thêm `"2"="https://www.google.com"` nếu muốn mở kèm tab Google.
- `ShowHomeButton` + `HomepageLocation`: nút Home luôn quay về trang voucher.
- `PasswordManagerEnabled = 0`: Chrome không đề nghị lưu mật khẩu của khách trên máy dùng chung.
- Script `deploy\make-client-chrome-reg.ps1` (chạy trên máy tính tiền) tự lấy IP thật và cổng để sinh file `client-chrome.reg`. Chép file này sang máy trạm ở chế độ ghi image, chạy, rồi lưu image.
- Kiểm tra trên máy trạm: mở `chrome://policy` thấy các giá trị trên là đã áp dụng.

### 10.5 Sao lưu
Máy tính tiền được tắt mỗi tối, nên sao lưu không hẹn giờ ban đêm mà chạy theo sự kiện:
- Mỗi lần service khởi động (tối đa một bản mỗi ngày) và ngay sau mỗi lần commit / hoàn tác import. Dùng SQLite online backup, giữ 30 bản gần nhất trong `data\backups\`.
- Khuyến nghị chép thư mục `data\backups\` ra USB hoặc lưu trữ đám mây mỗi tuần, phòng khi ổ cứng máy tính tiền hỏng.
- Khôi phục: dừng service → chép bản sao lưu đè lên `netvoucher.db` → chạy lại service.

### 10.6 Cài đặt và cập nhật
- Mã nguồn công khai trên GitHub (giấy phép MIT, không chứa dữ liệu thật của quán). Máy tính tiền tải bằng `git clone` rồi chạy `deploy\setup-windows.ps1`: cài thư viện, build giao diện, kiểm tra máy (tự sửa phần nguồn điện, luật chặn Node.js), cài tác vụ tự chạy và mở cổng.
- Cập nhật: `deploy\update-windows.ps1` kiểm tra bản mới, dừng server, sao lưu CSDL, `git pull`, cài thư viện, build giao diện, khởi động lại và kiểm tra `/api/health`. Lỗi giữa chừng thì chạy lại server bằng mã hiện có. `data\`, `config.json`, log không bị đụng tới; CSDL tự nâng cấp khi khởi động.

## 11. Bảo mật

Ứng dụng chỉ chạy trong LAN, nhưng voucher có giá trị thật (đổi được hàng), nên cần mức bảo vệ vừa đủ:

| Rủi ro | Biện pháp |
|---|---|
| Tên FNet ai cũng biết + mật khẩu mặc định `1` → người khác đăng nhập đổi quà | Bắt đổi mật khẩu lần đầu; quà phải nhận tại quầy (nhân viên nhận diện được khách); nhật ký đầy đủ để truy vết |
| Đoán mật khẩu | Giới hạn số lần đăng nhập sai theo tài khoản và theo IP |
| Khách sau dùng phiên của khách trước trên cùng máy | Máy trạm reset về image gốc sau mỗi lượt chơi (mất cookie); cookie phiên nên đóng Chrome là mất; nút Đăng xuất; quà chỉ nhận tại quầy, nhân viên thấy tên tài khoản trên đơn |
| Lộ mật khẩu từ CSDL | Băm bằng scrypt + salt, kể cả mật khẩu `1` |
| Truy cập trang quản trị trái phép | Tài khoản riêng cho admin / nhân viên, phân quyền kiểm tra ở server, cookie phiên (đóng Chrome là mất), trang setup chỉ mở từ localhost |
| File tải lên độc hại | Chỉ nhận đuôi / loại file cho phép, giới hạn dung lượng, đặt lại tên file, không bao giờ thực thi |
| Nghe lén trong LAN (HTTP không mã hóa) | Chấp nhận trong phạm vi quán; có thể nâng lên HTTPS bằng chứng chỉ tự ký nếu cần |
| Cộng trùng / sai số dư | Fingerprint + unique index, transaction, nhật ký không sửa xóa, đối soát số dư |

Ngoài ra: cookie `HttpOnly` + `SameSite=Strict`, kiểm tra header `Origin` với mọi request thay đổi dữ liệu, bật các header bảo mật cơ bản.

## 12. Yêu cầu phi chức năng
- Phục vụ đồng thời khoảng 50 máy trạm; trang tải dưới 1 giây trong LAN.
- Import file 5.000 dòng (xem trước + commit) dưới 5 giây.
- Service sẵn sàng trong vòng 1 phút sau khi máy tính tiền khởi động xong; chạy song song với FNet mà không làm chậm máy.
- Giao diện tiếng Việt; tiền định dạng `10.000đ`; voucher dùng dấu phẩy thập phân (`6,4`); ngày `dd/MM/yyyy`; múi giờ Asia/Ho_Chi_Minh.
- Giao diện người chơi theo phong cách gaming (nền tối, điểm nhấn neon), hiển thị tốt trên màn hình máy trạm và trên điện thoại.
- Chạy tốt trên Google Chrome bản hiện hành (máy trạm) và trình duyệt điện thoại.
- Không cần Internet để hoạt động (font, thư viện, ảnh đều đóng gói sẵn).

## 13. Tiêu chí nghiệm thu (MVP)

1. Import file 09/12 vào CSDL trống → bản xem trước đúng như mục 5.1: 9 dòng, 7 hợp lệ, 2 bỏ qua (khách vãng lai, 36.500đ), 91.000đ, **9,1 voucher**, 6 tài khoản mới.
2. Xác nhận → 6 tài khoản tồn tại với số voucher đúng như bảng (vd. `MEOMUOP99` = 2,5; `GAUCON12` = 0,2); đăng nhập `saobang` / `1` được và bị yêu cầu đổi mật khẩu.
3. Tải lại đúng file đó → bị chặn, không có voucher nào được cộng thêm.
4. Import tiếp file 10/12 → 31 dòng hợp lệ, 1 bỏ qua (`MAY-27`), 333.000đ, **33,3 voucher**, 23 người, 20 tài khoản mới; `RONGDEN07` = 6,4, `GAUCON12` = 2,2, `SAOBANG` = 3.
5. Tài khoản `0900000001` tồn tại đúng tên (còn số 0 ở đầu), có 0,1 voucher, đăng nhập được bằng `0900000001` / `1`.
6. Tải file chứa lại các dòng cũ cùng vài dòng mới → chỉ các dòng mới được tính. Dòng có nguồn thu hoặc phương thức là tiền tặng / khuyến mãi → bị bỏ qua, không cộng voucher.
7. Đổi quà trừ voucher và tồn kho ngay (kể cả giá lẻ như 1,5 voucher, không lệch số lẻ); hủy đơn hoàn đủ; bấm đổi hai lần thật nhanh khi chỉ đủ voucher cho một món → chỉ một đơn thành công.
8. Hoàn tác lô → số voucher trở về như trước lô; sau đó import lại đúng file được.
9. Thống kê ngày 09/12/2026 hiện 91.000đ, 9,1 voucher, 6 người, 6 tài khoản mới; ngày 10/12/2026 hiện 333.000đ, 33,3 voucher, 23 người, 20 tài khoản mới.
10. Reset mật khẩu → người chơi đăng nhập được bằng `1` và bị bắt đổi mật khẩu.
11. Tắt rồi bật lại máy tính tiền → máy trạm mở Chrome là vào thẳng trang voucher, không cần ai thao tác trên máy tính tiền.
12. Mọi thao tác ở mục 6.2 đều xuất hiện trong nhật ký thao tác.
13. File có dòng trừ lại tiền nạp → người bị nạp nhầm rồi trừ lại hết không được tạo tài khoản, người được nạp đúng được cộng đủ, lần nạp bấm trùng chỉ tính một lần (§5.3). Với dữ liệu thật (nếu có `server/test/private/`): kết quả từng ngày khớp số tính độc lập (§5.4).

## 14. Giả định và câu hỏi mở

### 14.1 Đã chốt với chủ quán (10/12/2026)

| # | Nội dung | Quyết định |
|---|---|---|
| 1 | Loại tiền được tính voucher | **Chỉ tiền nạp** ("Tiền nạp hội viên") |
| 2 | Tiền được tặng khi nạp (khuyến mãi) | **Không tính** |
| 3 | Số tiền lẻ | **Voucher tính số thập phân** (1.000đ = 0,1 voucher); không cần cộng dồn phần dư |
| 4 | Quán có mở qua 0h không? | **Không** — mỗi file là một ngày |
| 5 | Cài ứng dụng ở đâu? | **Máy tính tiền** |
| 6 | Máy trạm | **Chỉ ghi lại image cho Google Chrome**, trang khởi động là địa chỉ IP của web; vào được khi máy tính tiền đang bật |
| 7 | Nhận quà | **Nhận tại quầy, nhân viên xác nhận** → có **Khu nhân viên** riêng |
| 8 | Tiền tặng khi nạp | Code theo giả định §4.3 trước; chủ quán gửi file ngày có khuyến mãi sau để kiểm tra |
| 9 | Tự đăng xuất khi không thao tác? | **Không**, cho cả người chơi lẫn nhân viên / admin (11/12/2026) — khách chơi xong, máy trạm được reset về image gốc nên mất phiên. Phiên chỉ hết hạn sau 24 giờ để dọn dữ liệu cũ |

### 14.2 Giả định còn lại (dùng mặc định nếu không có ý kiến khác)

| # | Câu hỏi | Giả định hiện tại |
|---|---|---|
| 1 | Có bắt khách đổi mật khẩu khi đăng nhập lần đầu không? | Có |
| 2 | Voucher có hạn sử dụng không? | Không hết hạn (MVP) |
| 3 | Khi quán chạy khuyến mãi nạp tiền, tiền tặng có hiện trong file thống kê doanh thu không? | Không hiện (file chỉ ghi tiền thực thu); nếu có thì bị loại theo §4.3. Chủ quán sẽ gửi file ngày có khuyến mãi để kiểm tra |
| 4 | Dòng "Tiền nạp hội viên" số tiền âm có nghĩa là gì? | **Có gặp** (15 dòng / 15 ngày). Hiểu là nhân viên trừ lại tiền nạp (nạp nhầm, bấm trùng, hoàn tiền) → trừ vào tiền nạp ròng (§5.3). Cần chủ quán xác nhận. Hỗ trợ cả `.xls` |
| 5 | Máy tính tiền chạy Windows bản nào? | **Phải là Windows 10/11 64-bit** — Node.js 24 không chạy trên Windows 7/8.1 |
| 6 | Ai được import: chỉ chủ quán hay cả nhân viên? | Chỉ Admin |
