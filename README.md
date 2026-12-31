# SelfNote

Sổ ghi chú học tập chạy trên máy của bạn, trò chuyện với Claude qua Claude Code. Không cần API key.

## Cài đặt (Windows)

1. Giải nén vào chỗ cố định, ví dụ `Documents\SelfNote`. Đừng chạy ngay trong file zip.
2. Bấm đúp **Cai-dat.bat**. File này kiểm tra Node.js, tạo biểu tượng SelfNote trên Desktop rồi mở app.
3. Lần sau chỉ cần bấm biểu tượng SelfNote.

Cần có:
- **Node.js 22.13 trở lên**: https://nodejs.org
- **Claude Code** đã đăng nhập: https://code.claude.com/docs/en/setup

Chưa có Claude Code thì phần ghi chú vẫn dùng được, chỉ chưa hỏi Claude được.

Mac hoặc Linux: mở terminal trong thư mục này, chạy `node server.js`.

## Dữ liệu

| Thứ | Ở đâu |
|---|---|
| Ghi chú, mục, chat, thẻ nhớ, bản tổng hợp, chữ của tài liệu | `C:\Users\<tên>\SelfNote-data\selfnote.db` |
| Ảnh đã chèn, file gốc của tài liệu | `SelfNote-data\files` |
| Bản dự phòng mỗi ngày (giữ 7 bản) | `SelfNote-data\backup` |

Dữ liệu tách khỏi thư mục app, nên thay code mới không mất ghi chú. Muốn chuyển máy thì tắt app, chép cả thư mục `SelfNote-data`.

Khi hỏi Claude, nội dung ghi chú liên quan được gửi tới Anthropic để trả lời. Bản dự phòng chỉ gồm file `.db`, không gồm ảnh và file gốc của tài liệu.

## Mục và tài liệu

- **Mục**: mỗi mục một môn. Bấm "Mục mới" ở cuối danh sách, kéo ghi chú hoặc tài liệu từ mục này sang mục khác. Bỏ một mục không xóa đồ bên trong.
- **Tài liệu**: PDF, Word (.docx), PowerPoint (.pptx), .md, .txt, ảnh, tối đa 150 MB mỗi file. Bấm "Tài liệu" hoặc kéo thả vào cửa sổ, đọc ngay cạnh ghi chú. Word và PowerPoint hiện phần chữ, bảng và ảnh, không giữ nguyên cách dàn trang.
- PDF và ảnh cần Claude chép chữ một lần thì mới tìm kiếm và hỏi được.

## Hỏi trên tài liệu

- **Chọn tài liệu**: bấm nút kẹp giấy ở khung bên phải rồi tick những tài liệu Claude được đọc. Mỗi ghi chú nhớ lựa chọn riêng. Mở một tài liệu lần đầu thì app tự tick tài liệu đó cho ghi chú đang mở. Chữ của tài liệu đã tick được gửi tới Anthropic cùng câu hỏi.
- **Trích dẫn**: số tròn trong câu trả lời là nguồn. Rê chuột để xem trước, bấm để mở đúng đoạn trong tài liệu.
- **Tổng hợp**: soạn sơ đồ tư duy, tóm tắt, đề cương ôn tập, hỏi đáp từ ghi chú và tài liệu đã chọn. Bản đã soạn được giữ theo ghi chú.
- Mỗi lần Claude đọc tối đa khoảng 160.000 ký tự tài liệu. Dài hơn thì tài liệu dài chỉ được đọc phần đầu, và app báo tên tài liệu bị cắt.

## Cấu trúc code

| File | Việc |
|---|---|
| `server.js` | Máy chủ nhỏ trên 127.0.0.1, các đường dẫn API |
| `claude.js` | Gọi `claude -p`, nhận chữ dần dần, xử lý lỗi |
| `prompts.js` | **Lời dặn cho Claude, sửa ở đây để đổi cách trả lời** |
| `db.js` | Bảng SQLite, sao lưu, dọn thùng rác |
| `extract.js` | Lấy chữ và ảnh từ Word, PowerPoint, lấy chữ từ trang web |
| `public/editor.js` | Trình soạn thảo: đậm, nghiêng, cỡ chữ, màu, bảng… và chuyển qua lại với Markdown |
| `public/cite.js` | Chia tài liệu thành đoạn và đọc nhãn trích dẫn, máy chủ và giao diện dùng chung |
| `public/md.js` | Đọc Markdown thành HTML an toàn |
| `public/` | Phần giao diện còn lại |

App không dùng thư viện ngoài nên không cần `npm install`.

## Tùy chọn (biến môi trường)

| Biến | Tác dụng |
|---|---|
| `SELFNOTE_PORT` | Đổi cổng, mặc định 4317 |
| `SELFNOTE_DATA` | Đổi thư mục dữ liệu |
| `SELFNOTE_CLAUDE` | Chỉ đường dẫn tới Claude Code nếu app không tự tìm thấy |
| `SELFNOTE_USE_API_KEY=1` | Dùng `ANTHROPIC_API_KEY` thay cho gói Claude. Mặc định app bỏ qua key để không bị tính tiền ngoài ý muốn |

App dành cho dùng cá nhân bằng tài khoản của chính bạn. Muốn đưa cho nhiều người dùng chung thì cần chuyển sang Claude API.

Font Be Vietnam Pro và Mali dùng theo giấy phép SIL Open Font License 1.1.
