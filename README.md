# MindAtlas — Editorial Knowledge Studio

> Chuyển đổi tài liệu **PDF** (kể cả PDF scan) và **PowerPoint (PPTX)** thành bản đồ tri thức tương tác, hỗ trợ đối chiếu đa tài liệu, gắn cấp độ xác minh trích dẫn trung thực và lưu trữ tài liệu cục bộ theo kiến trúc **Local-First**.

[![Live Demo](https://img.shields.io/badge/Live_Demo-mind--atlas--topaz.vercel.app-B86E14?style=flat-square&logo=vercel&logoColor=white)](https://mind-atlas-topaz.vercel.app)
[![Release](https://img.shields.io/badge/Release-v2.2.0-1C1A17?style=flat-square)](https://github.com/nguyencaominh1729/mind-atlas/releases/tag/v2.2.0)
[![Next.js](https://img.shields.io/badge/Next.js-16_(Turbopack)-000000?style=flat-square&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/Vitest-126%2F126_Passed-7FA896?style=flat-square&logo=vitest&logoColor=white)](#kiểm-thử--chất-lượng-mã-nguồn)

<!-- Sau khi chụp ảnh màn hình Warm Paper Light / Archival Dark, lưu vào docs/preview.png rồi bỏ comment dòng dưới -->
<!-- ![MindAtlas Preview](./docs/preview.png) -->

---

## Tổng quan

Các công cụ tóm tắt AI truyền thống thường nén tài liệu dài thành một đoạn văn tuyến tính: nhanh để lướt nhưng khó thấy cấu trúc liên kết ý tưởng và khó kiểm chứng AI lấy thông tin từ đâu. **MindAtlas** đặt **Tài liệu gốc** và **Bản đồ tri thức** song song trong một không gian làm việc gọn gàng:

- **Khung trái (Tài liệu gốc / Source Reader):** Đọc trực tiếp PDF/PPTX, hiển thị khung tô sáng bán trong suốt theo tọa độ chuẩn hóa `0..1`, phát hiện & OCR trang scan bằng Gemini Vision, và cho phép bôi đen đoạn văn để tạo thẻ tri thức thủ công.
- **Khung phải (Bản đồ tri thức / Infinite Canvas):** Sơ đồ phân tầng tự động sắp xếp bằng ELK, 3 cấp độ thu phóng ngữ nghĩa (**Tổng quan / Tóm tắt / Chi tiết**), chỉnh sửa trực tiếp, chế độ kiểm duyệt trích dẫn (**Review Mode**) và đối chiếu **2–4 tài liệu** trong cùng một không gian.

Bạn có thể dùng thử ngay tại **[mind-atlas-topaz.vercel.app](https://mind-atlas-topaz.vercel.app)** với tài liệu mẫu (0 API call) hoặc tải file riêng lên ở chế độ **Dùng thử miễn phí** mà không cần đăng nhập.

---

## Tính năng chính (`v2.2.0`)

### 1. Giao diện Warm Paper Light / Archival Dark & Responsive dễ tiếp cận
- **2 chế độ giao diện:** **Warm Paper Light** (nền giấy ấm `#FAF8F4`, mặc định để đọc PDF ban ngày dịu mắt) và **Archival Dark** (`#121110`), chuyển đổi 1 chạm, chống nháy giao diện (FOUC) và đồng bộ giữa các tab trình duyệt.
- **Hướng dẫn nhanh 4 bước & ngôn ngữ tự nhiên:** Dải chào đón nhẹ nhàng cho người dùng mới (luôn mở lại qua nút `?` trên thanh trên cùng); ẩn công cụ debug **Anchor Bench** khỏi thanh tab chính (vẫn truy cập được qua `Ctrl+K`).
- **Tối ưu màn hình nhỏ (`< 1024px`):** Tự chuyển sang thanh tab **Tài liệu gốc | Bản đồ tri thức** để đọc và thao tác thoải mái mà không mất vị trí trang khi chuyển qua lại.

### 2. Bản đồ Tri thức Vô hạn & Thu phóng Ngữ nghĩa 3 tầng
- **Bố cục tự động ELK (`elkjs`) & Ghim vị trí (`pinnedPosition`):** Tự sắp xếp không chồng đè khi AI stream dữ liệu; kéo thả bất kỳ thẻ nào sẽ tự ghim tọa độ xuống IndexedDB (dùng **Tự động sắp xếp** khi muốn bố trí lại toàn bộ).
- **Semantic Zoom không chồng lấn + Khóa thủ công:**
  - **Tổng quan (Macro, `< 50%`):** Cấu trúc toàn tài liệu — tiêu đề, loại thẻ, số nhánh con và phạm vi trang/slide.
  - **Tóm tắt (Meso, `50% – dưới 105%`):** Tiêu đề, tóm tắt ngắn, nhãn nguồn và trạng thái xác minh.
  - **Chi tiết (Micro, `≥ 105%`):** Đầy đủ ý chính, trích dẫn nguyên văn, khu vực **Bằng chứng nguồn** và cuộn nội bộ thông minh.
  - Hỗ trợ vùng đệm **hysteresis** (`0.48/0.52`, `1.02/1.08`) chống giật tầng, đồng thời cho phép **khóa cứng** một chế độ hiển thị ngay trên `ZoomHud`.
- **Phân loại trực quan:** 5 loại thẻ (`Tài liệu`, `Phần`, `Khái niệm`, `Bằng chứng`, `Câu hỏi`) và 4 loại cạnh (`Phân cấp`, `Củng cố`, `Đối lập`, `Liên quan`).

### 3. Xác minh Trích dẫn, Chế độ Kiểm duyệt & Kiểm soát Chất lượng AI
- **Đồng bộ 2 chiều (Bản đồ ↔ Tài liệu gốc):** Bấm nhãn trang/slide (`p. XX` / `sl. XX`) trên thẻ để cuộn tới đúng trang và tô sáng vị trí gốc; bấm thẻ liên kết trên trang tài liệu để mở nhánh đang thu gọn và căn khung nhìn tới đúng nút.
- **5 mức xác minh trích dẫn trung thực:** Dựa trực tiếp trên kết quả căn chỉnh tọa độ thực tế từ `anchor-aligner` (không gắn nhãn "khớp chính xác" cho các dải trang rộng như `p. 5–15`):
  - **Khớp chính xác** (`exact`) — có tọa độ `0..1` và độ khớp cao.
  - **Gần đúng** (`approximate`) — có tọa độ nhưng khớp mờ / độ khớp thấp hơn.
  - **Cấp trang / Phạm vi** (`page`) — xác định được trang/slide hoặc dải trang rộng, chưa định vị đoạn đơn lẻ.
  - **AI suy luận** (`inferred`) — ý tổng hợp không có trích dẫn nguyên văn trực tiếp.
  - **Chưa xác minh** (`unverified`) — chưa khớp được nguồn gốc.
- **Chế độ Kiểm duyệt (Review Mode):** Đánh dấu nhanh 1 chạm từng nút (`Chính xác`, `Cần sửa`, `Thiếu căn cứ`, `Trùng lặp`), theo dõi bộ đếm `Đã kiểm chứng: X / N nút`, lọc theo trạng thái và lưu bền xuống Dexie (hỗ trợ Undo/Redo). Các nút tạo thủ công bằng bôi đen trong Source Reader mặc định là `Chính xác`.
- **Chống cắt cụt trích dẫn & cảnh báo trùng lặp:** Chuẩn hóa ranh giới câu/từ tiếng Việt (`cleanExcerptBoundary`) để loại bỏ dấu lửng (`—`, `–`, `:`, `,`, `;`, `(`); phát hiện các cặp nút có nguy cơ trùng lặp nội dung (so khớp không dấu + Jaccard similarity) để cảnh báo nhẹ mà không tự xóa dữ liệu người dùng.

### 4. Đối chiếu Đa tài liệu (Cross-Atlas)
- **Chọn 2–4 tài liệu** đã có trong thư viện (bao gồm cả tài liệu mẫu hoặc PDF/PPTX đã tải lên) để xây dựng bản đồ tổng hợp chung; tự động chia đều ngân sách trang (water-filling) để không tài liệu nào bị bỏ sót.
- **Chuyển tab tài liệu gốc tự động:** Chip trích dẫn gắn màu định danh từng nguồn (`Doc 1 · p. 02`, `Doc 2 · sl. 04`); bấm vào chip của tài liệu nào thì Source Reader tự chuyển sang đúng tài liệu đó và bật highlight `0..1`.
- **Khung Đối chiếu 2 nguồn:** Bấm chọn bất kỳ cạnh xuyên tài liệu nào (`supports`, `contrasts`, `references`) để mở thẻ so sánh **Nguồn A ↔ Nguồn B** cạnh nhau kèm trích dẫn, badge xác minh, nút nhảy về từng file gốc và cảnh báo `Chưa đủ căn cứ đối chiếu` nếu một trong hai phía thiếu bằng chứng trực tiếp.

### 5. Nhận diện chữ cho PDF Scan (OCR qua Gemini Vision)
- **Phát hiện thuần phía client (0 API call ngầm):** Chỉ hiện banner gợi ý khi mở PDF có trang ảnh không chứa lớp chữ; chỉ chạy OCR khi người dùng chủ động bấm **OCR bằng Gemini Vision**.
- **An toàn giới hạn payload:** Nén JPEG cạnh dài tối đa `1400px` (chất lượng `0.78`), gửi tuần tự theo batch `2` trang có thanh tiến trình và nút **Hủy** (giữ nguyên các trang đã nhận diện xong).
- **Hỗ trợ bôi đen & highlight trên trang scan:** Quy đổi tọa độ `box_2d` (`0..1000`) từ Gemini Vision sang hệ `0..1` (`SourceSpan`), gắn badge `OCR` cạnh số trang và lưu bền vào IndexedDB để tải lại trang không phải OCR lại.

### 6. Chỉnh sửa trực tiếp, Undo/Redo & Command Palette (`Ctrl+K`)
- Sửa nội dung nút inline (hỗ trợ gõ tiếng Việt IME an toàn), thêm nút con, xóa nút/cạnh (bảo vệ nút gốc duy nhất), kéo nối/đổi loại cạnh trực tiếp trên Canvas.
- Bôi đen đoạn văn (`>= 8` ký tự) ngay trên PDF/PPTX → bấm thanh nổi **`+ Tạo nút tri thức`** để sinh nút `Bằng chứng` có tọa độ `0..1`.
- **Lịch sử Undo/Redo 50 bước** tách biệt theo từng tài liệu và lưu ngay xuống Dexie.
- **Command Palette (`Ctrl+K` / `⌘K`):** Tìm kiếm tiếng Việt không dấu chuẩn NFD (xử lý cả `đ`/`Đ` → `d`), chuyển tài liệu, đổi giao diện Sáng/Tối, bật Review Mode, mở hướng dẫn, gọi `Anchor Bench` và chạy toàn bộ lệnh xuất tệp.

### 7. Xuất & Sao lưu đa định dạng (không phụ thuộc thư viện nặng)
| Định dạng | Công dụng |
| :--- | :--- |
| **`.mindatlas.json`** | Sao lưu & khôi phục có kiểm tra schema Zod v4 (`schemaVersion: 1`) |
| **`.png` (Retina 2x)** | Ảnh sắc nét để chèn slide/báo cáo (rasterize từ SVG thuần, giới hạn an toàn `8192px`/cạnh) |
| **`.svg`** | Vector chuẩn giữ đường cong Bezier, màu sắc và font tiếng Việt |
| **`.md` (Markdown)** | Dàn ý phân cấp kèm YAML frontmatter, trích dẫn blockquote và nguồn |
| **`.canvas` (Obsidian)** | Tuân thủ **JSON Canvas Spec 1.0**, mở trực tiếp trong Obsidian |
| **`.csv` (Anki)** | Bộ thẻ ôn tập chuẩn RFC 4180 kèm **UTF-8 BOM**, nhập thẳng vào Anki không lỗi dấu |

*(Mọi tệp xuất từ **Cross-Atlas** đều ghi kèm nhãn tên nguồn `[Tên file · p. XX]` / `[Tên file · sl. XX]`.)*

---

## Kiến trúc Dữ liệu & Minh bạch Quyền riêng tư

MindAtlas theo mô hình **Local-First cho lưu trữ**, nghĩa là **tài liệu gốc và bản đồ được giữ trên trình duyệt của bạn**, nhưng các tác vụ AI cần gửi phần nội dung liên quan tới **Google Gemini**. Bạn có thể xem lại bảng này ngay trong mục **Dữ liệu & Bảo mật** trên ứng dụng:

| Loại dữ liệu | Nơi lưu / Luồng xử lý |
| :--- | :--- |
| **File PDF / PPTX gốc** | Lưu cục bộ trong **IndexedDB (Dexie)** trên trình duyệt; không lưu vào cơ sở dữ liệu máy chủ MindAtlas. |
| **Bản đồ, ghi chú & trạng thái kiểm duyệt** | Lưu cục bộ trong **IndexedDB** trên trình duyệt. |
| **Khóa API riêng (BYOK)** | Lưu trong **`localStorage`** (dùng lại giữa các lần mở) hoặc **`sessionStorage`** (tự xóa khi đóng tab) theo lựa chọn của bạn; gửi qua header `x-gemini-api-key` khi gọi API, không lưu/ghi log phía server và không đi kèm tệp xuất. |
| **Nội dung gửi AI** | Chỉ khi bạn chủ động bấm *Tạo bản đồ*, *Đào sâu*, *Đối chiếu* hoặc *OCR*, phần văn bản đã trích xuất (hoặc ảnh JPEG nén khi OCR) đi qua API Route stateless (`/api/analyze`, `/api/ocr`) tới **Google Gemini** để xử lý. |
| **Bản sao lưu & tệp xuất** | Tạo trực tiếp trên trình duyệt và tải về máy của bạn. |

### Chế độ Dùng thử Miễn phí vs. BYOK
- **Public Free Trial (không cần đăng nhập):** Cấp mặc định **`3` lượt tạo bản đồ/đối chiếu**, **`5` lượt đào sâu nhánh**, và **`10` trang OCR** mỗi ngày/IP (giới hạn `20` trang/slide mỗi lượt dùng thử; bộ đếm qua Upstash Redis REST API hoặc In-Memory fallback khi chạy local).
- **BYOK (Khóa API cá nhân):** Bỏ qua giới hạn lượt/số trang dùng thử và mở khóa chọn model AI. Đã có nút **Xóa khóa ngay** để dọn sạch khóa ở cả `localStorage` lẫn `sessionStorage`.

> Lưu ý: Mọi lưu trữ `localStorage`/`sessionStorage` trên trình duyệt đều nằm cùng origin với ứng dụng web; do đó không nên dán khóa có quyền thanh toán cao trên thiết bị công cộng.

---

## Kiến trúc & Công nghệ

| Thành phần | Công nghệ sử dụng | Vai trò |
| :--- | :--- | :--- |
| **Framework** | Next.js 16 (`16.5.3`, Turbopack), React 19, TypeScript 5 | App Router, API Route Handlers (`/api/analyze`, `/api/ocr`, `/api/quota`) |
| **Canvas & Auto-Layout** | `@xyflow/react` v13, `elkjs` (`elk.bundled.js`) | Đồ thị tương tác, Semantic Zoom + hysteresis, bố cục phân tầng |
| **State & Lưu trữ cục bộ** | Zustand, Dexie.js (IndexedDB) | State tập trung, lưu trữ bền vững qua reload |
| **AI & Validation** | Gemini API (`gemini-3.5-flash-lite` mặc định), `ai@7`, Zod v4 | Streaming NDJSON, structured outputs cho OCR/tổng hợp, kiểm tra schema |
| **Xử lý Tài liệu** | `pdfjs-dist`, bộ phân tích PPTX phía client | Đọc văn bản, dựng text-layer, OCR client batching & tọa độ `0..1` |
| **Rate Limiting** | Upstash Redis REST API (`fetch` thuần) + In-Memory fallback | Kiểm soát hạn mức Public Free Trial không cần thêm SDK |
| **Giao diện** | Tailwind CSS, CSS Custom Properties, Native `<dialog>` | Dual Theme Warm Paper Light / Archival Dark, đạt tương phản WCAG AA |
| **Kiểm thử** | Vitest (TDD Red-Green), ESLint | `15` suites / `126/126` unit tests |

---

## Cấu trúc thư mục

```text
MindAtlas/
├── docs/                        # Đặc tả sản phẩm (SPEC.md) & hệ thống thiết kế (DESIGN.md)
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── analyze/         # POST streaming NDJSON (initial, expand, cross)
│   │   │   ├── ocr/             # POST Gemini Vision OCR theo batch (max 3 trang/request)
│   │   │   └── quota/           # GET kiểm tra hạn mức Free Trial & OCR theo IP
│   │   ├── globals.css          # CSS Variables Light/Dark, React Flow & highlight styles
│   │   └── layout.tsx           # Nhúng script khởi tạo theme chống FOUC
│   ├── components/
│   │   ├── canvas/              # KnowledgeCanvas, AtlasNode, AtlasNodeEditor, SemanticEdge, ZoomHud
│   │   ├── reader/              # SourceReaderPane, PdfViewer, PptxSlideViewer, AnchorHighlightOverlay, DocumentDropzone
│   │   └── studio/              # MindAtlasStudio, SplitWorkspace, TopBar, CommandPalette, SynthesisInspector,
│   │                            # ByokSettingsModal, CrossAtlasModal, EdgeEvidencePanel, OnboardingGuide, AnchorTestBenchPanel
│   ├── lib/
│   │   ├── ai/                  # prompts, schemas, client-stream, graph-mapper, graph-merge, cross-atlas,
│   │   │                        # ocr-schema, rate-limit, byok-storage, excerpt-quality, verification
│   │   ├── db/                  # Dexie schema & atlas-repository
│   │   ├── graph/               # Undo/Redo history stack & immutable mutations
│   │   ├── io/                  # Export/Import .mindatlas.json, .md, .svg, .png, .canvas, .csv
│   │   ├── layout/              # ELK layout, Semantic Zoom hysteresis/lock, subtree collapse
│   │   ├── parsers/             # PDF/PPTX parser, scan-detector, pdf-ocr-client, anchor-aligner, geometry
│   │   ├── search/              # Tìm kiếm tiếng Việt không dấu chuẩn NFD
│   │   └── ui/                  # Theme & Onboarding localStorage helpers
│   ├── store/                   # Zustand store trung tâm (useAtlasStore.ts)
│   └── types/                   # Kiểu dữ liệu & Zod v4 schemas lõi (atlas.ts)
└── tests/                       # Bộ kiểm thử TDD Vitest (15 suites, 126 tests)
```

---

## Cài đặt & Chạy cục bộ

### 1. Yêu cầu
- **Node.js** `>= 20` và `npm`

### 2. Clone & Cài đặt
```bash
git clone [https://github.com/nguyencaominh1729/mind-atlas.git](https://github.com/nguyencaominh1729/mind-atlas.git)
cd mind-atlas
npm install
```

### 3. Biến môi trường (`.env.local` — tùy chọn)
Ứng dụng chạy được ngay không cần `.env.local` (xem tài liệu mẫu hoặc nhập Gemini API Key trực tiếp qua nút **API Key**). Để bật chế độ **Public Free Trial** phía server, tạo `.env.local`:

```env
# Bật chế độ dùng thử miễn phí bằng Server Key (tùy chọn)
GOOGLE_GENERATIVE_AI_API_KEY=your_gemini_api_key

# Bộ đếm IP phân tán trên Production (tùy chọn — bỏ trống sẽ fallback In-Memory ở local)
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your_upstash_rest_token

# Hạn mức dùng thử mặc định (có thể tùy chỉnh)
FREE_TRIAL_DAILY_GENERATE_LIMIT=3
FREE_TRIAL_DAILY_EXPAND_LIMIT=5
FREE_TRIAL_DAILY_OCR_PAGES_LIMIT=10
FREE_TRIAL_MAX_UNITS=20
```

### 4. Khởi chạy
```bash
npm run dev
```
Mở trình duyệt tại `http://localhost:3000`.

---

## Kiểm thử & Chất lượng mã nguồn

```bash
# Chạy toàn bộ unit tests (15 suites / 126 tests)
npm test

# Kiểm tra lint (0 lỗi, 0 cảnh báo)
npm run lint

# Kiểm tra TypeScript & build production (Turbopack)
npm run build
```

---

## Phím tắt nhanh

| Phím tắt | Chức năng |
| :--- | :--- |
| `Ctrl+K` / `⌘K` | Mở **Command Palette** (tìm không dấu, đổi theme, mở `Anchor Bench`, xuất tệp...) |
| `Ctrl+Z` / `⌘Z` | Hoàn tác thao tác đồ thị (Undo — tối đa 50 bước) |
| `Ctrl+Y` / `Ctrl+Shift+Z` / `⌘⇧Z` | Làm lại thao tác đồ thị (Redo) |
| `↑` `↓` `←` `→` | Di chuyển vùng chọn giữa các nút |
| `Enter` | Mở đoạn nguồn chính của nút đang chọn |
| `Space` | Thu gọn / Mở rộng nhánh con |
| `E` | Đào sâu nút đang chọn bằng AI |
| `F` | Căn toàn bộ đồ thị vừa khung nhìn (Fit View) |
| `Delete` / `Backspace` | Xóa nút hoặc cạnh đang chọn (bảo vệ nút gốc) |
| `[` | Ẩn / Hiện khung Tài liệu gốc |

---
---

## Tác giả

Phát triển bởi **Nguyễn Cao Minh** ([@nguyencaominh1729](https://github.com/nguyencaominh1729)).
