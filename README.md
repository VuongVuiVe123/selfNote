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
| Ghi chú, chat, thẻ nhớ | `C:\Users\<tên>\SelfNote-data\selfnote.db` |
| Ảnh, PDF đã chèn | `SelfNote-data\files` |
| Bản dự phòng mỗi ngày (giữ 7 bản) | `SelfNote-data\backup` |

Dữ liệu tách khỏi thư mục app, nên thay code mới không mất ghi chú. Muốn chuyển máy thì tắt app, chép cả thư mục `SelfNote-data`.

Khi hỏi Claude, nội dung ghi chú liên quan được gửi tới Anthropic để trả lời. Bản dự phòng chỉ gồm file `.db`, không gồm ảnh và PDF.

## Cấu trúc code

| File | Việc |
|---|---|
| `server.js` | Máy chủ nhỏ trên 127.0.0.1, các đường dẫn API |
| `claude.js` | Gọi `claude -p`, nhận chữ dần dần, xử lý lỗi |
| `prompts.js` | **Lời dặn cho Claude, sửa ở đây để đổi cách trả lời** |
| `db.js` | Bảng SQLite, sao lưu, dọn thùng rác |
| `extract.js` | Lấy chữ từ Word, PowerPoint, trang web |
| `public/` | Giao diện |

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
