import { buildAtlasGraphFromSynthesis } from "@/lib/ai/graph-mapper";
import type { AtlasSynthesisBatch } from "@/lib/ai/schemas";
import type {
  AtlasDocument,
  AtlasGraphRecord,
  DocumentUnit,
  NormalizedRect,
  TextSpanGeometry,
} from "@/types/atlas";

export const INSTANT_DEMO_DOCUMENT_ID = "demo_mindatlas_architecture_v1";

export interface InstantDemoBundle {
  document: AtlasDocument;
  units: DocumentUnit[];
  graph: AtlasGraphRecord;
}

interface SlideSpanDraft {
  text: string;
  rect: NormalizedRect;
}

function buildSlideUnit(params: {
  unitIndex: number;
  heading: string;
  speakerNotes?: string;
  blocks: readonly SlideSpanDraft[];
}): DocumentUnit {
  const spans: TextSpanGeometry[] = [];
  const parts: string[] = [];
  let cursor = 0;

  for (let i = 0; i < params.blocks.length; i++) {
    const block = params.blocks[i];
    if (i > 0) {
      parts.push("\n");
      cursor += 1;
    }
    const start = cursor;
    parts.push(block.text);
    cursor += block.text.length;
    spans.push({
      text: block.text,
      start,
      end: cursor,
      rect: block.rect,
    });
  }

  return {
    unitIndex: params.unitIndex,
    aspectRatio: 16 / 9,
    heading: params.heading,
    plainText: parts.join(""),
    speakerNotes: params.speakerNotes,
    spans,
  };
}

const DEMO_UNITS: DocumentUnit[] = [
  buildSlideUnit({
    unitIndex: 1,
    heading: "Kiến trúc Tri thức Không gian cho Tài liệu Dài",
    speakerNotes:
      "Mở đầu bản nghiên cứu kiến trúc MindAtlas: lý do tài liệu PDF và slide dài thường gây đứt gãy ngữ cảnh khi đọc tuyến tính.",
    blocks: [
      {
        text: "Kiến trúc Tri thức Không gian cho Tài liệu Dài",
        rect: { x: 0.06, y: 0.07, w: 0.88, h: 0.14 },
      },
      {
        text: "Đọc tuyến tính trên tài liệu dài hơn 50 trang làm mất bức tranh tổng thể và khiến người nghiên cứu khó đối chiếu lập luận chéo giữa các chương.",
        rect: { x: 0.06, y: 0.27, w: 0.88, h: 0.19 },
      },
      {
        text: "Giải pháp Bản đồ Tri thức (Spatial Knowledge Atlas) biến toàn bộ báo cáo thành đồ thị phân cấp kết nối hai chiều với tài liệu nguồn.",
        rect: { x: 0.06, y: 0.51, w: 0.88, h: 0.19 },
      },
      {
        text: "Toàn bộ quá trình trích xuất PDF và PPTX diễn ra 100% tại trình duyệt để bảo toàn quyền riêng tư dữ liệu gốc.",
        rect: { x: 0.06, y: 0.74, w: 0.88, h: 0.16 },
      },
    ],
  }),
  buildSlideUnit({
    unitIndex: 2,
    heading: "Trích xuất Cục bộ 0..1 & Lưu trữ Local-First",
    speakerNotes:
      "Nhấn mạnh khác biệt cốt lõi: không upload file nhị phân lên máy chủ Vercel; IndexedDB qua Dexie giúp F5 khôi phục dưới 500ms.",
    blocks: [
      {
        text: "Trích xuất Cục bộ 0..1 & Lưu trữ Local-First",
        rect: { x: 0.06, y: 0.07, w: 0.88, h: 0.14 },
      },
      {
        text: "Mọi khối văn bản trích từ PDF hoặc OOXML PPTX đều được chuẩn hóa sang hệ tọa độ tỷ lệ 0..1 độc lập với độ phóng đại màn hình.",
        rect: { x: 0.06, y: 0.26, w: 0.88, h: 0.19 },
      },
      {
        text: "Cơ sở dữ liệu IndexedDB thông qua Dexie lưu trữ tệp gốc, danh sách trang đã phân tích và đồ thị tri thức với thời gian khôi phục dưới 500ms khi tải lại trang.",
        rect: { x: 0.06, y: 0.49, w: 0.88, h: 0.21 },
      },
      {
        text: "Cơ chế băm SHA-256 tự động khử trùng lặp khi người dùng mở lại cùng một tài liệu và giữ giới hạn mềm 100 trang PDF hoặc 80 slide PPTX.",
        rect: { x: 0.06, y: 0.74, w: 0.88, h: 0.18 },
      },
    ],
  }),
  buildSlideUnit({
    unitIndex: 3,
    heading: "Đường ống Tổng hợp AI Streaming NDJSON",
    speakerNotes:
      "Giải thích vì sao MindAtlas dùng POST /api/analyze trả về NDJSON thay vì EventSource SSE: cần gửi body phân đoạn lớn và header x-gemini-api-key BYOK.",
    blocks: [
      {
        text: "Đường ống Tổng hợp AI Streaming NDJSON",
        rect: { x: 0.06, y: 0.07, w: 0.88, h: 0.14 },
      },
      {
        text: "Client gom nhóm các trang theo mục lục chương và đóng gói thẻ ngữ cảnh gọn nhẹ dạng [UNIT p.14] hoặc [UNIT sl.08] kèm ghi chú diễn giả.",
        rect: { x: 0.06, y: 0.26, w: 0.88, h: 0.19 },
      },
      {
        text: "Route Handler phát luồng application/x-ndjson dựa trên schema phẳng không đệ quy để tương thích tuyệt đối chế độ structuredOutputs của Gemini 2.5 Flash.",
        rect: { x: 0.06, y: 0.49, w: 0.88, h: 0.21 },
      },
      {
        text: "Bộ điều tiết luồng chỉ phát bản cập nhật khi số lượng nút tăng thêm hoặc sau tối thiểu 120ms khi nội dung trọng yếu thay đổi, giúp giao diện không bị giật khung hình.",
        rect: { x: 0.06, y: 0.74, w: 0.88, h: 0.19 },
      },
    ],
  }),
  buildSlideUnit({
    unitIndex: 4,
    heading: "Căn chỉnh Trích dẫn (Anchor Grounding) Chính xác",
    speakerNotes:
      "Khẳng định nguyên tắc không bao giờ để LLM bịa tọa độ pixel hay float; toàn bộ bounding box do bộ căn chỉnh cục bộ tính toán.",
    blocks: [
      {
        text: "Căn chỉnh Trích dẫn (Anchor Grounding) Chính xác",
        rect: { x: 0.06, y: 0.07, w: 0.88, h: 0.14 },
      },
      {
        text: "Thay vì yêu cầu mô hình ngôn ngữ đoán tọa độ hình học, AI chỉ trả về chỉ số trang cùng một đoạn trích nguyên văn ngắn từ tài liệu nguồn.",
        rect: { x: 0.06, y: 0.26, w: 0.88, h: 0.19 },
      },
      {
        text: "Thuật toán Anchor Aligner phía client so khớp chính xác chuỗi chuẩn hóa NFC bảo toàn dấu tiếng Việt, sau đó dự phòng bằng cửa sổ từ mờ khi văn bản bị ngắt dòng.",
        rect: { x: 0.06, y: 0.49, w: 0.88, h: 0.21 },
      },
      {
        text: "Kết quả thử nghiệm trên 320 trích dẫn tiếng Việt đạt tỷ lệ định vị khung highlight chính xác 96.4% với điểm tin cậy trung bình 0.94.",
        rect: { x: 0.06, y: 0.74, w: 0.88, h: 0.18 },
      },
    ],
  }),
  buildSlideUnit({
    unitIndex: 5,
    heading: "Zoom Ngữ nghĩa 3 Tầng & Bố cục Đồ thị ELK",
    speakerNotes:
      "Giới thiệu cầu nối sang Chặng 3: 3 tầng Macro / Meso / Micro với ngưỡng trễ hysteresis để tránh nhấp nháy ở ranh giới zoom.",
    blocks: [
      {
        text: "Zoom Ngữ nghĩa 3 Tầng & Bố cục Đồ thị ELK",
        rect: { x: 0.06, y: 0.07, w: 0.88, h: 0.14 },
      },
      {
        text: "Hệ thống chia tỷ lệ thu phóng thành ba tầng hiển thị rõ rệt: Macro dưới 0.50 để xem cấu trúc tổng thể, Meso từ 0.50 đến 1.05 để đọc ý chính, và Micro từ 1.05 trở lên cho bằng chứng chi tiết.",
        rect: { x: 0.06, y: 0.25, w: 0.88, h: 0.22 },
      },
      {
        text: "Ngưỡng trễ hysteresis 0.48/0.52 và 1.02/1.08 ngăn hiện tượng nhấp nháy giao diện khi người dùng cuộn chuột sát ranh giới chuyển tầng.",
        rect: { x: 0.06, y: 0.51, w: 0.88, h: 0.19 },
      },
      {
        text: "Các nút chỉ đăng ký trạng thái tầng zoom đã lượng tử hóa thay vì tọa độ pan liên tục, giữ tốc độ khung hình ổn định trên đồ thị hơn 100 nút.",
        rect: { x: 0.06, y: 0.74, w: 0.88, h: 0.18 },
      },
    ],
  }),
  buildSlideUnit({
    unitIndex: 6,
    heading: "Bảo mật BYOK, Ranh giới V1 & Câu hỏi Mở",
    speakerNotes:
      "Tổng kết nguyên tắc bảo mật khóa API và các đánh đổi có chủ đích ở phiên bản V1 (như hoãn OCR ảnh quét sang V2).",
    blocks: [
      {
        text: "Bảo mật BYOK, Ranh giới V1 & Câu hỏi Mở",
        rect: { x: 0.06, y: 0.07, w: 0.88, h: 0.14 },
      },
      {
        text: "Khóa Gemini API của người dùng chỉ lưu tại localStorage trình duyệt và gửi tạm qua header x-gemini-api-key, tuyệt đối không ghi log hay lưu trên máy chủ.",
        rect: { x: 0.06, y: 0.26, w: 0.88, h: 0.19 },
      },
      {
        text: "Phiên bản V1 chủ động hoãn nhận dạng OCR cho PDF dạng ảnh quét nhằm giữ dung lượng gói ứng dụng gọn nhẹ và độ trễ phân tích thấp.",
        rect: { x: 0.06, y: 0.49, w: 0.88, h: 0.19 },
      },
      {
        text: "Thách thức mở cần nghiên cứu ở V2 là đồng bộ đồ thị đa thiết bị mã hóa đầu cuối mà không phá vỡ cam kết bảo mật local-first.",
        rect: { x: 0.06, y: 0.72, w: 0.88, h: 0.19 },
      },
    ],
  }),
];

const DEMO_DOCUMENT: AtlasDocument = {
  id: INSTANT_DEMO_DOCUMENT_ID,
  title: "Kiến trúc Tri thức Không gian — MindAtlas V1",
  fileName: "MindAtlas-Architecture-InstantDemo.pptx",
  format: "pptx",
  mimeType:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  byteSize: 48_640,
  contentHash: "0".repeat(64),
  unitCount: DEMO_UNITS.length,
  language: "vi",
  parseStatus: "ready",
  createdAt: 1_760_000_000_000,
  updatedAt: 1_760_000_000_000,
  outline: [
    { title: "1. Đặt vấn đề & Local-First", unitIndex: 1, level: 0 },
    { title: "2. Đường ống AI Streaming & Anchor Grounding", unitIndex: 3, level: 0 },
    { title: "3. Semantic Zoom, Bảo mật BYOK & Ranh giới V1", unitIndex: 5, level: 0 },
  ],
};

const DEMO_SYNTHESIS_BATCH: AtlasSynthesisBatch = {
  documentLanguage: "vi",
  nodes: [
    {
      id: "root_0",
      parentId: null,
      kind: "root",
      title: "Kiến trúc Tri thức Không gian MindAtlas V1",
      summary:
        "Bản đồ tổng hợp chuyển hóa tài liệu PDF/PPTX dài thành đồ thị tri thức có khả năng kiểm chứng trích dẫn hai chiều với tọa độ chuẩn hóa 0..1 và xử lý 100% cục bộ.",
      keyPoints: [
        "Trích xuất PDF/PPTX hoàn toàn phía trình duyệt, bảo vệ dữ liệu nhạy cảm",
        "Tổng hợp AI theo luồng NDJSON phẳng kèm bộ căn chỉnh trích dẫn cục bộ",
        "Sẵn sàng mở rộng sang Canvas Zoom ngữ nghĩa 3 tầng và BYOK an toàn",
      ],
      unitIndex: 1,
      unitEndIndex: 6,
      verbatimQuote:
        "Giải pháp Bản đồ Tri thức (Spatial Knowledge Atlas) biến toàn bộ báo cáo thành đồ thị phân cấp kết nối hai chiều với tài liệu nguồn.",
      tags: ["mindatlas", "spatial-atlas", "v1"],
    },
    {
      id: "sec_1",
      parentId: "root_0",
      kind: "section",
      title: "Nền tảng Local-First & Chuẩn hóa Tọa độ 0..1",
      summary:
        "Giải quyết giới hạn đọc tuyến tính bằng trích xuất hình học cục bộ và lưu trữ bền vững trong IndexedDB.",
      keyPoints: [
        "Giữ 100% tệp nhị phân tại trình duyệt",
        "Chuẩn hóa bounding box sang tỷ lệ 0..1 độc lập zoom",
      ],
      unitIndex: 1,
      unitEndIndex: 2,
      verbatimQuote:
        "Toàn bộ quá trình trích xuất PDF và PPTX diễn ra 100% tại trình duyệt để bảo toàn quyền riêng tư dữ liệu gốc.",
      tags: ["local-first", "ingestion"],
    },
    {
      id: "con_1_1",
      parentId: "sec_1",
      kind: "concept",
      title: "Hệ tọa độ tỷ lệ 0..1 độc lập độ phóng đại",
      summary:
        "Chuẩn hóa vị trí mọi khối văn bản về miền [0, 1] giúp khung highlight khớp chính xác trên cả PDF Canvas lẫn PPTX Slide từ 50% đến 200%.",
      keyPoints: [
        "Loại bỏ sai lệch khi thay đổi kích thước khung đọc",
        "Thống nhất định dạng SourceAnchor cho cả PDF và PPTX",
      ],
      unitIndex: 2,
      unitEndIndex: 2,
      verbatimQuote:
        "Mọi khối văn bản trích từ PDF hoặc OOXML PPTX đều được chuẩn hóa sang hệ tọa độ tỷ lệ 0..1 độc lập với độ phóng đại màn hình.",
      tags: ["geometry", "coordinates"],
    },
    {
      id: "ev_1_1",
      parentId: "con_1_1",
      kind: "evidence",
      title: "Khôi phục workspace IndexedDB dưới 500ms",
      summary:
        "Dexie lưu đồng bộ tài liệu, đơn vị văn bản và đồ thị kết hợp SHA-256 khử trùng lặp.",
      keyPoints: [
        "F5 khôi phục tức thì dưới 500ms",
        "Giới hạn mềm V1: 100 trang PDF / 80 slide PPTX",
      ],
      unitIndex: 2,
      unitEndIndex: 2,
      verbatimQuote:
        "Cơ sở dữ liệu IndexedDB thông qua Dexie lưu trữ tệp gốc, danh sách trang đã phân tích và đồ thị tri thức với thời gian khôi phục dưới 500ms khi tải lại trang.",
      tags: ["dexie", "performance"],
    },
    {
      id: "sec_2",
      parentId: "root_0",
      kind: "section",
      title: "Đường ống AI Streaming NDJSON & Anchor Grounding",
      summary:
        "Kết hợp schema phẳng tương thích Gemini 2.5 Flash với thuật toán so khớp trích dẫn tiếng Việt cục bộ.",
      keyPoints: [
        "Gom nhóm phân cấp theo mục lục và thẻ [UNIT ...]",
        "Điều tiết luồng NDJSON >= 120ms và flush ngay khi thêm nút mới",
      ],
      unitIndex: 3,
      unitEndIndex: 4,
      verbatimQuote:
        "Route Handler phát luồng application/x-ndjson dựa trên schema phẳng không đệ quy để tương thích tuyệt đối chế độ structuredOutputs của Gemini 2.5 Flash.",
      tags: ["ndjson", "gemini"],
    },
    {
      id: "con_2_1",
      parentId: "sec_2",
      kind: "concept",
      title: "Điều tiết delta NDJSON chống giật giao diện",
      summary:
        "Chỉ phát các thay đổi có ý nghĩa (tăng số lượng nút hoặc sau 120ms khi trường chính đổi), loại bỏ hoàn toàn bản sao trùng lặp theo từng token.",
      keyPoints: [
        "Flush tức thì mỗi khi có nút mới mọc lên",
        "Tiết kiệm băng thông và giảm chu kỳ re-render phía client",
      ],
      unitIndex: 3,
      unitEndIndex: 3,
      verbatimQuote:
        "Bộ điều tiết luồng chỉ phát bản cập nhật khi số lượng nút tăng thêm hoặc sau tối thiểu 120ms khi nội dung trọng yếu thay đổi, giúp giao diện không bị giật khung hình.",
      tags: ["streaming", "throttle"],
    },
    {
      id: "con_2_2",
      parentId: "sec_2",
      kind: "concept",
      title: "Tách biệt sinh trích dẫn và tính toán tọa độ",
      summary:
        "LLM chỉ chịu trách nhiệm chỉ ra số trang và câu trích nguyên văn; Anchor Aligner cục bộ thực hiện so khớp NFC và fuzzy token window để sinh bounding box thật.",
      keyPoints: [
        "Không để mô hình bịa tọa độ hình học",
        "Bảo toàn dấu tiếng Việt NFC và xử lý từ bị ngắt dòng",
      ],
      unitIndex: 4,
      unitEndIndex: 4,
      verbatimQuote:
        "Thuật toán Anchor Aligner phía client so khớp chính xác chuỗi chuẩn hóa NFC bảo toàn dấu tiếng Việt, sau đó dự phòng bằng cửa sổ từ mờ khi văn bản bị ngắt dòng.",
      tags: ["anchor-aligner", "vietnamese"],
    },
    {
      id: "ev_2_1",
      parentId: "con_2_2",
      kind: "evidence",
      title: "Độ chính xác định vị trích dẫn tiếng Việt đạt 96.4%",
      summary:
        "Kiểm chứng thực nghiệm trên 320 trích dẫn tiếng Việt cho độ tin cậy trung bình 0.94.",
      keyPoints: [
        "320 mẫu trích dẫn tiếng Việt thực tế",
        "Độ tin cậy trung bình 0.94 vượt ngưỡng hiển thị",
      ],
      unitIndex: 4,
      unitEndIndex: 4,
      verbatimQuote:
        "Kết quả thử nghiệm trên 320 trích dẫn tiếng Việt đạt tỷ lệ định vị khung highlight chính xác 96.4% với điểm tin cậy trung bình 0.94.",
      tags: ["benchmark", "accuracy"],
    },
    {
      id: "sec_3",
      parentId: "root_0",
      kind: "section",
      title: "Zoom Ngữ nghĩa 3 Tầng, Bảo mật BYOK & Phạm vi V1",
      summary:
        "Kiểm soát mật độ hiển thị cho đồ thị lớn cùng mô hình khóa API người dùng tự quản lý.",
      keyPoints: [
        "Ba tầng Macro / Meso / Micro có hysteresis chống nhấp nháy",
        "BYOK lưu duy nhất trong localStorage, không log trên máy chủ",
      ],
      unitIndex: 5,
      unitEndIndex: 6,
      verbatimQuote:
        "Hệ thống chia tỷ lệ thu phóng thành ba tầng hiển thị rõ rệt: Macro dưới 0.50 để xem cấu trúc tổng thể, Meso từ 0.50 đến 1.05 để đọc ý chính, và Micro từ 1.05 trở lên cho bằng chứng chi tiết.",
      tags: ["semantic-zoom", "security"],
    },
    {
      id: "con_3_1",
      parentId: "sec_3",
      kind: "concept",
      title: "Ngưỡng trễ Hysteresis & Lượng tử hóa LOD",
      summary:
        "Sử dụng vùng đệm 0.48/0.52 và 1.02/1.08 cùng selector chỉ theo dõi tầng zoom giúp ngăn nhấp nháy và bỏ re-render khi kéo canvas.",
      keyPoints: [
        "Tránh dao động liên tục quanh ngưỡng 0.50 và 1.05",
        "Giữ mượt trên đồ thị vượt quá 100 nút",
      ],
      unitIndex: 5,
      unitEndIndex: 5,
      verbatimQuote:
        "Ngưỡng trễ hysteresis 0.48/0.52 và 1.02/1.08 ngăn hiện tượng nhấp nháy giao diện khi người dùng cuộn chuột sát ranh giới chuyển tầng.",
      tags: ["hysteresis", "lod"],
    },
    {
      id: "ev_3_1",
      parentId: "sec_3",
      kind: "evidence",
      title: "Cơ chế BYOK không lưu khóa API ở máy chủ",
      summary:
        "Khóa Gemini API ở nguyên localStorage và chỉ đi qua header HTTP tạm thời cho từng phiên phân tích.",
      keyPoints: [
        "Truyền qua header x-gemini-api-key",
        "Tách biệt hoàn toàn khỏi IndexedDB và URL",
      ],
      unitIndex: 6,
      unitEndIndex: 6,
      verbatimQuote:
        "Khóa Gemini API của người dùng chỉ lưu tại localStorage trình duyệt và gửi tạm qua header x-gemini-api-key, tuyệt đối không ghi log hay lưu trên máy chủ.",
      tags: ["byok", "privacy"],
    },
    {
      id: "q_1",
      parentId: "sec_3",
      kind: "question",
      title: "Ranh giới OCR ảnh quét ảnh hưởng thế nào đến tài liệu lịch sử?",
      summary:
        "Hoãn OCR giúp V1 nhẹ và nhanh, nhưng người dùng tải PDF scan sẽ cần cảnh báo sớm hoặc quy trình OCR tách biệt ở V2.",
      keyPoints: [
        "Cân bằng giữa kích thước bundle client và độ phủ tài liệu scan",
        "Cân nhắc tùy chọn OCR WebAssembly tải lười cho V2",
      ],
      unitIndex: 6,
      unitEndIndex: 6,
      verbatimQuote:
        "Phiên bản V1 chủ động hoãn nhận dạng OCR cho PDF dạng ảnh quét nhằm giữ dung lượng gói ứng dụng gọn nhẹ và độ trễ phân tích thấp.",
      tags: ["trade-off", "v2-roadmap"],
    },
    {
      id: "q_2",
      parentId: "sec_3",
      kind: "question",
      title: "Làm sao đồng bộ đa thiết bị mà vẫn giữ nguyên cam kết local-first?",
      summary:
        "Đồng bộ đám mây ở V2 cần kiến trúc mã hóa đầu cuối phía client trước khi rời trình duyệt để không đánh mất lợi thế riêng tư.",
      keyPoints: [
        "Nghiên cứu CRDT + mã hóa khóa phía người dùng",
        "Giữ khả năng xuất/nhập tệp .mindatlas.json ngoại tuyến",
      ],
      unitIndex: 6,
      unitEndIndex: 6,
      verbatimQuote:
        "Thách thức mở cần nghiên cứu ở V2 là đồng bộ đồ thị đa thiết bị mã hóa đầu cuối mà không phá vỡ cam kết bảo mật local-first.",
      tags: ["sync", "e2ee"],
    },
  ],
  edges: [
    { id: "e_r_s1", source: "root_0", target: "sec_1", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_r_s2", source: "root_0", target: "sec_2", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_r_s3", source: "root_0", target: "sec_3", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_s1_c1", source: "sec_1", target: "con_1_1", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_c1_ev1", source: "con_1_1", target: "ev_1_1", relation: "supports", label: "kiểm chứng", confidence: 0.96 },
    { id: "e_s2_c1", source: "sec_2", target: "con_2_1", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_s2_c2", source: "sec_2", target: "con_2_2", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_c2_ev2", source: "con_2_2", target: "ev_2_1", relation: "supports", label: "đo lường", confidence: 0.95 },
    { id: "e_c2_ref_c1", source: "con_2_2", target: "con_1_1", relation: "references", label: "dùng hệ 0..1", confidence: 0.93 },
    { id: "e_s3_c1", source: "sec_3", target: "con_3_1", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_s3_ev3", source: "sec_3", target: "ev_3_1", relation: "hierarchy", label: null, confidence: 1 },
    { id: "e_s3_q1", source: "sec_3", target: "q_1", relation: "contrasts", label: "đánh đổi V1", confidence: 0.88 },
    { id: "e_s3_q2", source: "sec_3", target: "q_2", relation: "references", label: "mở rộng V2", confidence: 0.9 },
  ],
};

/**
 * Returns a fresh, pre-computed 0-API-Call Instant Demo workspace bundle whose
 * SourceAnchors are computed directly via `alignQuoteToAnchors()` against the
 * demo DocumentUnit spans for guaranteed 0..1 visual accuracy.
 */
export function createInstantDemoBundle(): InstantDemoBundle {
  const document: AtlasDocument = {
    ...DEMO_DOCUMENT,
    outline: DEMO_DOCUMENT.outline.map((item) => ({ ...item })),
  };

  const units: DocumentUnit[] = DEMO_UNITS.map((unit) => ({
    ...unit,
    spans: unit.spans.map((span) => ({ ...span, rect: { ...span.rect } })),
  }));

  const graph = buildAtlasGraphFromSynthesis({
    document,
    units,
    batch: DEMO_SYNTHESIS_BATCH,
    isComplete: true,
    version: 1,
    now: DEMO_DOCUMENT.updatedAt,
  });

  return {
    document,
    units,
    graph,
  };
}
