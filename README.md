# MindAtlas — Editorial Knowledge Studio

> Biến tài liệu **PDF** và **PowerPoint (PPTX)** dài thành bản đồ tri thức tương tác vô hạn, có trích dẫn định vị chính xác đến từng đoạn văn bản gốc (`0..1`) và vận hành theo kiến trúc **Local-First**.

[![Live Demo](https://img.shields.io/badge/Live_Demo-mind--atlas--topaz.vercel.app-E59A3C?style=flat-square&logo=vercel&logoColor=white)](https://mind-atlas-topaz.vercel.app)
[![Version](https://img.shields.io/badge/Version-v1.2-1A1917?style=flat-square)](https://github.com/nguyencaominh1729/mind-atlas/releases)
[![Next.js](https://img.shields.io/badge/Next.js-16_(Turbopack)-000000?style=flat-square&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/Vitest-80%2F80_Passed-7FA896?style=flat-square&logo=vitest&logoColor=white)](#kiểm-thử--chất-lượng-mã-nguồn)

<!-- Chèn ảnh chụp màn hình hoặc GIF 15s (kéo PDF -> node mọc live -> bấm chip nhảy highlight) vào đây -->
<!-- ![MindAtlas Preview](./docs/preview.png) -->

---

## Tổng quan

Các công cụ tóm tắt tài liệu truyền thống thường trả về một khối văn bản tuyến tính khó kiểm chứng nguồn và khó nhìn thấy mối liên hệ giữa các ý tưởng. **MindAtlas** giải quyết bài toán này bằng không gian làm việc hai khung (Split Workspace):

- **Khung trái (Source Reader):** Đọc trực tiếp PDF/PPTX, hiển thị khung tô sáng **Archival Amber** theo tọa độ chuẩn hóa `0..1`, hỗ trợ bôi đen đoạn văn bản để tạo nút tri thức thủ công.
- **Khung phải (Infinite Knowledge Canvas):** Đồ thị tri thức phân tầng bố cục tự động bằng ELK, hỗ trợ thu phóng ngữ nghĩa 3 cấp độ (**Macro / Meso / Micro**), chỉnh sửa trực tiếp, đào sâu theo nhánh bằng AI và lưu toàn bộ trạng thái cục bộ trên trình duyệt qua **IndexedDB (Dexie)**.

Người dùng có thể **trải nghiệm ngay lập tức** trên bản [Live Demo](https://mind-atlas-topaz.vercel.app) bằng **Instant Demo** (0 API call) hoặc tải tài liệu thật lên ở chế độ **Dùng thử miễn phí** mà không cần đăng nhập hay cấu hình API key.

---

## Tính năng chính (`v1.2`)

### 1. Bản đồ Tri thức Vô hạn & Semantic Zoom 3 tầng
- **Bố cục tự động ELK (`elkjs`):** Tự động sắp xếp đồ thị phân tầng không chồng đè, áp dụng debounce mượt mà trong lúc AI đang stream dữ liệu.
- **Bảo toàn vị trí cá nhân (`pinnedPosition`):** Kéo thả nút bất kỳ sẽ tự động ghim tọa độ và lưu xuống IndexedDB; chạy lại layout một phần hoặc đào sâu nhánh mới không làm xô lệch các nút bạn đã sắp xếp (có nút **Re-layout** khi muốn đặt lại toàn bộ).
- **Semantic Zoom có vùng đệm Hysteresis** (chống giật tầng khi zoom quanh ranh giới):
  - **Macro (`< 50%`):** Toàn cảnh cấu trúc — tiêu đề, màu phân loại nút, số lượng nhánh con và phạm vi trang/slide.
  - **Meso (`50% – 105%`):** Tổng quan ý chính — tiêu đề, tóm tắt 1–3 câu, chip trích dẫn `SourceAnchor` và thẻ từ khóa.
  - **Micro (`>= 105%`):** Đọc sâu — đầy đủ `keyPoints`, trích dẫn nguyên văn (*Newsreader italic*, bôi đen copy được), toàn bộ nguồn đối chiếu và cơ chế cuộn nội bộ thông minh (chỉ chặn zoom khi thẻ tràn chiều cao, không tạo điểm mù zoom trên thẻ ngắn).
- **Phân loại ngữ nghĩa trực quan:** 5 loại nút (`Root`, `Section`, `Concept`, `Evidence`, `Question`) và 4 loại quan hệ cạnh (`Hierarchy`, `Supports`, `Contrasts`, `References`).

### 2. Đồng bộ 2 chiều thực sự (Canvas ↔ Source Reader)
- **Canvas → Reader:** Bấm chip trích dẫn (`p. XX` / `sl. XX`) trên bất kỳ nút nào → Source Reader tự cuộn mượt đến đúng trang/slide và nhấp nháy khung định vị `0..1` ở đúng đoạn văn bản gốc.
- **Reader → Canvas:** Mỗi trang/slide hiển thị dải chip số lượng nút được neo tới; bấm vào chip hoặc bấm trực tiếp lên khung highlight sẽ tự động mở các nhánh đang thu gọn và pan/zoom mượt tới đúng nút trên Canvas.

### 3. Tổng hợp AI Streaming, Đào sâu & Thu gọn nhánh
- **NDJSON Streaming tốc độ cao:** Phân tích tài liệu trực tiếp qua `gemini-3.5-flash-lite`, tự nhận diện ngôn ngữ tài liệu (Tiếng Việt / Tiếng Anh) và hiển thị các nút tri thức dần theo thời gian thực.
- **Đào sâu không phá hủy (`Expand`):** Chọn bất kỳ nút nào để yêu cầu AI phân tích sâu thêm nhánh con; cơ chế hợp nhất đồ thị tự remap ID chống xung đột, nối cạnh chuẩn và bảo toàn nguyên vẹn đồ thị cũ nếu gặp lỗi mạng/hết hạn mức.
- **Thu gọn / Mở rộng nhánh (Collapse Subtree):** Gập gọn các nhánh con theo cạnh `Hierarchy`, hiển thị badge số lượng nút đang ẩn (`+N`) và lưu nguyên trạng thái sau khi tải lại trang (`F5`).

### 4. Chỉnh sửa trực tiếp, Undo/Redo & Bôi đen tạo nút
- **Soạn thảo trực tiếp trên Canvas:** Sửa nội dung nút inline (tiêu đề, tóm tắt, loại nút, ý chính, thẻ — hỗ trợ gõ tiếng Việt IME an toàn), thêm nút con thủ công, xóa nút/cạnh (bảo vệ nút `Root` duy nhất) và kéo nối/đổi loại cạnh trực tiếp.
- **Lịch sử Undo / Redo 50 bước:** Hỗ trợ `Ctrl+Z` / `Ctrl+Y` cho mọi thay đổi đồ thị (sửa nội dung, kéo ghim, thêm/xóa, re-layout, AI expand), tự đồng bộ xuống IndexedDB và tách biệt lịch sử giữa các tài liệu.
- **Source-to-Node Highlight:** Bôi đen đoạn văn bản (`>= 8` ký tự) ngay trên trang PDF hoặc slide PPTX → bấm thanh nổi **`+ Tạo nút tri thức`** để sinh ngay một nút `Evidence` có sẵn tọa độ trích dẫn `0..1`.

### 5. Command Palette (`⌘K` / `Ctrl+K`) & Phím tắt toàn diện
- Tìm kiếm tức thì nút tri thức, tài liệu đã lưu và toàn bộ lệnh Studio; hỗ trợ **tìm tiếng Việt không dấu chuẩn NFD** (xử lý cả `đ`/`Đ` → `d`, ví dụ gõ `"tien xu ly"` khớp `"Tiền xử lý dữ liệu"`).
- Điều hướng trực tiếp giữa các nút bằng phím mũi tên, gập/mở nhánh, đào sâu và căn chỉnh khung nhìn ngay từ bàn phím.

### 6. Kiến trúc Local-First, Chế độ Dùng thử Miễn phí & BYOK
- **Dùng thử ngay không cần đăng nhập:** Chế độ Public Free Trial cấp **3 lượt Tạo bản đồ** và **5 lượt Đào sâu / ngày / IP** (tối đa **20 trang/slide** mỗi lượt dùng thử), đếm lượt phân tán bằng **Upstash Redis REST API** (tự fallback sang In-Memory khi chạy local).
- **BYOK (Bring Your Own Key):** Nhập Gemini API Key cá nhân ngay trên trình duyệt để bỏ qua toàn bộ giới hạn lượt/số trang và mở khóa tùy chọn model. Khóa cá nhân lưu cục bộ và gửi qua header khi gọi API, không lưu trên server.

### 7. Sao lưu & Xuất dữ liệu
- **Export / Import `.mindatlas.json`:** Đóng gói có phiên bản (`schemaVersion: 1`), kiểm tra hợp lệ chặt bằng Zod v4, loại bỏ binary blob nặng để file nhẹ nhưng trình đọc vẫn hiển thị được nội dung văn bản đã trích xuất khi nhập lại.
- **Export Markdown (`.md`):** Xuất dàn ý phân cấp sạch đẹp kèm YAML frontmatter, trích dẫn blockquote và chỉ mục nguồn `[p. XX]` / `[sl. XX]`.

---

## Kiến trúc & Công nghệ

| Thành phần | Công nghệ sử dụng | Vai trò |
| :--- | :--- | :--- |
| **Framework** | Next.js 16 (`16.5.3`, Turbopack), React, TypeScript | App Router, API Route Handlers (`POST /api/analyze`, `GET /api/quota`) |
| **Canvas & Auto-Layout** | `@xyflow/react` v13, `elkjs` (`elk.bundled.js`) | Đồ thị tương tác 60fps, Semantic Zoom, bố cục phân tầng |
| **Quản lý State & Lưu trữ** | Zustand, Dexie.js (IndexedDB) | State tập trung, lưu trữ Local-First bền vững qua F5 |
| **AI & Validation** | Gemini API (`gemini-3.5-flash-lite`), Zod v4 | Tổng hợp NDJSON streaming, kiểm tra schema nghiêm ngặt |
| **Xử lý Tài liệu** | `pdf.js`, bộ phân tích PPTX phía client | Đọc văn bản, dựng text-layer và căn chỉnh tọa độ `0..1` |
| **Rate Limiting** | Upstash Redis REST API (`fetch` thuần) + In-Memory fallback | Kiểm soát hạn mức Public Free Trial không cần thêm SDK nặng |
| **Kiểm thử** | Vitest (TDD Red-Green), ESLint | 80/80 unit tests bao phủ parser, layout, graph merge, quota, editor |
| **Thiết kế UI** | Tailwind CSS, Native `<dialog>`, *Editorial Knowledge Studio* | Hệ thống token màu ấm, viền hairline `1px`, hỗ trợ `prefers-reduced-motion` |

---

## Cấu trúc thư mục

```text
MindAtlas/
├── docs/                        # Tài liệu đặc tả (SPEC.md) và hệ thống thiết kế (DESIGN.md)
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── analyze/         # Endpoint streaming NDJSON tổng hợp & đào sâu (BYOK + Free Trial)
│   │   │   └── quota/           # Endpoint kiểm tra hạn mức dùng thử theo IP
│   │   └── globals.css          # Token màu Editorial, style React Flow & animation
│   ├── components/
│   │   ├── canvas/              # KnowledgeCanvas, AtlasNode, AtlasNodeEditor, SemanticEdge, ZoomHud
│   │   ├── reader/              # SourceReaderPane, PdfViewer, PptxSlideViewer, AnchorHighlightOverlay
│   │   └── studio/              # MindAtlasStudio, SplitWorkspace, TopBar, CommandPalette, SynthesisInspector, ByokSettingsModal
│   ├── lib/
│   │   ├── ai/                  # Prompts, Zod schemas, NDJSON client stream, graph-merge, rate-limit
│   │   ├── db/                  # Dexie schema & atlas-repository
│   │   ├── graph/               # Undo/Redo history stack & immutable graph mutations
│   │   ├── io/                  # Export/Import .mindatlas.json & Markdown
│   │   ├── layout/              # ELK auto-layout, Semantic Zoom hysteresis, subtree collapse
│   │   ├── parsers/             # PDF/PPTX parser, chunker, anchor-aligner, geometry 0..1
│   │   └── search/              # Tìm kiếm tiếng Việt bỏ dấu chuẩn NFD
│   ├── store/                   # Zustand store trung tâm (useAtlasStore.ts)
│   └── types/                   # Định nghĩa kiểu dữ liệu & Zod schemas lõi (atlas.ts)
└── tests/                       # Bộ kiểm thử TDD Vitest (10 suites, 80 tests)
```

---

## Cài đặt & Chạy cục bộ

### 1. Yêu cầu môi trường
- **Node.js** `>= 20` và `npm`

### 2. Clone dự án & Cài đặt thư viện
```bash
git clone [https://github.com/nguyencaominh1729/mind-atlas.git](https://github.com/nguyencaominh1729/mind-atlas.git)
cd mind-atlas
npm install
```

### 3. Cấu hình biến môi trường (`.env.local`)
Ứng dụng **có thể chạy ngay không cần `.env.local`** (xem Instant Demo hoặc nhập Gemini API Key trực tiếp qua nút **API Key** trên giao diện). Nếu muốn bật chế độ **Public Free Trial** ở phía server, tạo tệp `.env.local`:

```env
# Bật chế độ dùng thử miễn phí bằng Server Key (tùy chọn)
GOOGLE_GENERATIVE_AI_API_KEY=your_gemini_api_key

# Lưu bộ đếm IP phân tán trên Production (tùy chọn — bỏ trống sẽ tự dùng In-Memory khi chạy local)
UPSTASH_REDIS_REST_URL=[https://your-instance.upstash.io](https://your-instance.upstash.io)
UPSTASH_REDIS_REST_TOKEN=your_upstash_rest_token

# Tùy chỉnh hạn mức dùng thử (không bắt buộc, bên dưới là giá trị mặc định)
FREE_TRIAL_DAILY_GENERATE_LIMIT=3
FREE_TRIAL_DAILY_EXPAND_LIMIT=5
FREE_TRIAL_MAX_UNITS=20
```

### 4. Khởi chạy
```bash
npm run dev
```
Truy cập `http://localhost:3000`.

---

## Kiểm thử & Chất lượng mã nguồn

Dự án được phát triển theo quy trình **TDD (Red-Green)** cho toàn bộ logic lõi (parser, anchor aligner, ELK layout, hysteresis zoom, graph merge, rate limiting, undo/redo và export/import):

```bash
# Chạy toàn bộ unit tests (10 suites / 80 tests)
npm test

# Kiểm tra lint
npm run lint

# Kiểm tra TypeScript & build production (Turbopack)
npm run build
```

---

## Phím tắt nhanh

| Phím tắt | Chức năng |
| :--- | :--- |
| `Ctrl+K` / `⌘K` | Mở **Command Palette** (tìm nút không dấu, đổi tài liệu, chạy lệnh nhanh) |
| `Ctrl+Z` / `⌘Z` | Hoàn tác thao tác đồ thị (Undo — tối đa 50 bước) |
| `Ctrl+Y` / `Ctrl+Shift+Z` / `⌘⇧Z` | Làm lại thao tác đồ thị (Redo) |
| `↑` `↓` `←` `→` | Di chuyển vùng chọn giữa các nút trên Canvas |
| `Enter` | Nhảy Source Reader tới trích dẫn chính của nút đang chọn |
| `Space` | Thu gọn / Mở rộng nhánh con (Collapse / Expand Subtree) |
| `E` | Đào sâu nút đang chọn bằng AI (`mode: "expand"`) |
| `F` | Căn toàn bộ đồ thị vừa khung nhìn (Fit View) |
| `Delete` / `Backspace` | Xóa nút hoặc cạnh đang chọn (bảo vệ nút `Root`) |
| `[` | Ẩn / Hiện khung Source Reader |

---

## Lộ trình phát triển (Roadmap)

- [x] **v1.0:** Đọc PDF/PPTX + định vị tọa độ `0..1`, tổng hợp AI streaming, Infinite Canvas (ELK + Semantic Zoom 3 tầng), Deep Drilldown, Collapse Subtree, Command Palette `⌘K`, Export/Import `.mindatlas.json` & Markdown.
- [x] **v1.1:** Chế độ Public Free Trial (Server Key + giới hạn lượt theo IP qua Upstash Redis REST API + `/api/quota`).
- [x] **v1.2:** Chỉnh sửa trực tiếp nút/cạnh trên Canvas, lịch sử Undo/Redo 50 bước và bôi đen văn bản trên Source Reader tạo nút thủ công.
- [ ] **v1.3:** Xuất sơ đồ đa định dạng — Vector `.svg`, ảnh Retina `.png`, **Obsidian JSON Canvas (`.canvas`)** và thẻ ôn tập **Anki CSV**.
- [ ] **v1.4:** Hỗ trợ **OCR cho PDF scan** (trang ảnh không có lớp text) bằng Gemini Vision.
- [ ] **v2.0:** **Multi-Document Cross-Atlas** — liên kết, đối chiếu điểm bổ trợ (`supports`) và mâu thuẫn (`contrasts`) xuyên nhiều tài liệu trong cùng một không gian tri thức.

---

## Tác giả

Phát triển bởi **Nguyễn Cao Minh** ([@nguyencaominh1729](https://github.com/nguyencaominh1729)).
