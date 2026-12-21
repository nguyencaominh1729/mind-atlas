import { describe, expect, it } from "vitest";
import { createInstantDemoBundle } from "@/lib/demo/instant-demo";
import {
  buildAnkiFlashcards,
  exportAtlasToAnkiCsv,
  normalizeAnkiTag,
} from "@/lib/io/export-anki";
import {
  buildObsidianCanvasData,
  exportAtlasToObsidianCanvas,
} from "@/lib/io/export-canvas";
import { buildExportFileName } from "@/lib/io/export-import";
import {
  computePngTargetDimensions,
  escapeXml,
  renderAtlasToSvg,
  wrapSvgText,
} from "@/lib/io/export-svg";
import type {
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
} from "@/types/atlas";

/**
 * Minimal strict RFC 4180 CSV parser used by tests to verify round-trip fidelity
 * across commas, doubled quotes, embedded newlines, and UTF-8 BOM.
 */
function parseRfc4180Csv(rawWithBom: string): string[][] {
  const text = rawWithBom.startsWith("\uFEFF") ? rawWithBom.slice(1) : rawWithBom;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error("Unterminated quoted field in CSV");
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function makeNode(
  id: string,
  overrides: Partial<AtlasFlowNode["data"]> & { x?: number; y?: number } = {},
): AtlasFlowNode {
  const { x = 0, y = 0, ...dataOverrides } = overrides;
  return {
    id,
    type: "atlas",
    position: { x, y },
    data: {
      nodeId: id,
      documentId: "doc_test_v13",
      kind: "concept",
      title: `Node ${id}`,
      summary: "Tóm tắt mặc định cho nút tri thức.",
      keyPoints: ["Luận điểm 1", "Luận điểm 2"],
      depth: 1,
      unitRange: [1, 1],
      anchors: [
        {
          id: `anc_${id}`,
          documentId: "doc_test_v13",
          unitKind: "pdf-page",
          unitIndex: 2,
          rects: [{ x: 0.1, y: 0.2, w: 0.6, h: 0.1 }],
          quote: "Trích dẫn kiểm thử",
          confidence: 0.95,
        },
      ],
      tags: ["MindAtlas", "Kiến thức cốt lõi"],
      collapsed: false,
      descendantCount: 0,
      status: "ready",
      ...dataOverrides,
    },
  };
}

function makeEdge(
  id: string,
  source: string,
  target: string,
  relation: "hierarchy" | "supports" | "contrasts" | "references" = "hierarchy",
  label?: string,
): AtlasFlowEdge {
  return {
    id,
    type: "semantic",
    source,
    target,
    data: { relation, ...(label ? { label } : {}) },
  };
}

function makeDirectionalTestGraph(): AtlasGraphRecord {
  const nodes: AtlasFlowNode[] = [
    makeNode("root", {
      kind: "root",
      title: "Kiến trúc <Script> & \"Tổng quan\" 'V1.3'",
      summary: "Tài liệu gốc kiểm thử độ bền XML & tiếng Việt có dấu.",
      keyPoints: [],
      depth: 0,
      unitRange: [1, 10],
      anchors: [],
      tags: ["root tag"],
      x: 0,
      y: 0,
    }),
    makeNode("sec_1", {
      kind: "section",
      title: "Chương 1: Nền tảng phân tích",
      summary: "Khung lý thuyết về trích xuất ngữ nghĩa cục bộ.",
      keyPoints: ["Tọa độ chuẩn hóa 0..1", "Không gửi tệp nhị phân lên server"],
      depth: 1,
      unitRange: [1, 4],
      x: 420,
      y: 0,
    }),
    makeNode("sec_empty", {
      kind: "section",
      title: "Chương rỗng chỉ làm tiêu đề",
      summary: "   ",
      keyPoints: [],
      depth: 1,
      unitRange: [5, 5],
      anchors: [],
      x: 420,
      y: 340,
    }),
    makeNode("con_1", {
      kind: "concept",
      title: "Đồ thị tri thức, \"nhánh con\" & ngữ cảnh",
      summary:
        "Kết hợp bố cục ELK có thứ tự với khả năng thu gọn nhánh,\ncho phép đọc tập trung không quá tải.",
      keyPoints: [
        "Giữ nguyên vị trí ghim của người dùng",
        "Hỗ trợ dấu phẩy, ngoặc kép \"Anki\" chuẩn RFC 4180",
      ],
      verbatimExcerpt: "Không gian hóa tài liệu dài giúp giữ mạch lập luận.",
      depth: 2,
      unitRange: [2, 3],
      tags: ["  ELK Layout  ", "Semantic\tZoom", "mindatlas"],
      x: 840,
      y: 0,
    }),
    makeNode("evi_1", {
      kind: "evidence",
      title: "Dữ liệu thực nghiệm <500ms>",
      summary: "Khôi phục workspace từ IndexedDB đạt dưới 500ms trên 100 trang.",
      keyPoints: ["Độ trễ trung vị 180ms"],
      verbatimExcerpt: "IndexedDB khôi phục <500ms> & ổn định.",
      depth: 3,
      unitRange: [3, 3],
      x: 840,
      y: 360,
    }),
    makeNode("q_1", {
      kind: "question",
      title: "Khi nào cần xuất chế độ Micro thay vì Meso?",
      summary: "So sánh mật độ chữ khi chèn hình vào slide và tài liệu nghiên cứu.",
      keyPoints: ["Slide ưu tiên Meso", "Nghiên cứu sâu ưu tiên Micro"],
      depth: 2,
      unitRange: [4, 4],
      x: 0,
      y: 360,
    }),
  ];

  const edges: AtlasFlowEdge[] = [
    makeEdge("e_root_sec1", "root", "sec_1", "hierarchy"),
    makeEdge("e_root_secEmpty", "root", "sec_empty", "hierarchy"),
    makeEdge("e_sec1_con1", "sec_1", "con_1", "hierarchy"),
    makeEdge("e_con1_evi1", "con_1", "evi_1", "hierarchy"),
    makeEdge("e_sec1_q1", "sec_1", "q_1", "hierarchy"),
    makeEdge("e_evi_supports_con", "evi_1", "con_1", "supports", "CHỨNG MINH"),
    makeEdge("e_q_contrasts_con", "q_1", "con_1", "contrasts", "PHẢN BIỆN <A&B>"),
    makeEdge("e_con_refs_sec", "con_1", "root", "references", "THAM CHIẾU"),
  ];

  return {
    documentId: "doc_test_v13",
    version: 3,
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 0.85 },
    collapsedNodeIds: [],
    updatedAt: 1735000000000,
  };
}

describe("v1.3 — Vector SVG & Retina PNG Export (src/lib/io/export-svg.ts)", () => {
  it("escapes XML special characters safely and wraps Vietnamese text cleanly", () => {
    expect(escapeXml(`<script>alert("x" & 'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
    );

    const wrapped = wrapSvgText(
      "Kiến trúc bản đồ tri thức không gian cho tài liệu dài tiếng Việt có dấu đầy đủ",
      24,
      2,
    );
    expect(wrapped.length).toBe(2);
    expect(wrapped[1].endsWith("…")).toBe(true);
    expect(wrapped.join(" ")).toContain("Kiến trúc");
  });

  it("renders valid Editorial Knowledge Studio SVG without NaN, preserving Vietnamese and escaping XML", () => {
    const graph = makeDirectionalTestGraph();
    const svg = renderAtlasToSvg(graph, {
      title: 'Báo cáo <Kiến trúc> & "Đánh giá"',
      format: "pdf",
    });

    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toMatch(/viewBox="0 0 \d+(\.\d+)? \d+(\.\d+)?"/);
    expect(svg).toMatch(/width="\d+"/);
    expect(svg).toMatch(/height="\d+"/);
    expect(svg).not.toContain("NaN");
    expect(svg).not.toContain("Infinity");
    expect(svg).not.toContain("undefined");

    // Editorial Knowledge Studio palette tokens & markers
    expect(svg).toContain("#121110");
    expect(svg).toContain("#1A1917");
    expect(svg).toContain("#2B2926");
    expect(svg).toContain("#EDEAE2");
    expect(svg).toContain("#E59A3C");
    expect(svg).toContain("#7FA896");
    expect(svg).toContain("#D97757");
    expect(svg).toContain("<marker");
    expect(svg).toContain("atlas-dot-grid");

    // Strict XML escaping — raw tags must never leak
    expect(svg).not.toContain("<Script>");
    expect(svg).not.toContain("<Kiến trúc>");
    expect(svg).not.toContain("<A&B>");
    expect(svg).toContain("&lt;Script&gt;");
    expect(svg).toContain("&amp;");

    // Vietnamese Unicode preserved intact + citations + footer attribution
    expect(svg).toContain("Chương 1: Nền tảng phân tích");
    expect(svg).toContain("[p. 2]");
    expect(svg).toContain("MindAtlas · ");
    expect(svg).toContain(`${graph.nodes.length} nút`);
  });

  it("respects collapsedNodeIds by default and supports includeCollapsed option", () => {
    const graph: AtlasGraphRecord = {
      ...makeDirectionalTestGraph(),
      collapsedNodeIds: ["sec_1"],
    };

    const visibleSvg = renderAtlasToSvg(graph, {
      title: "Tài liệu kiểm thử thu gọn",
      format: "pdf",
    });
    expect(visibleSvg).toContain('data-node-id="sec_1"');
    expect(visibleSvg).not.toContain('data-node-id="con_1"');
    expect(visibleSvg).not.toContain('data-node-id="evi_1"');
    expect(visibleSvg).not.toContain('data-node-id="q_1"');
    // Only root, sec_1, sec_empty remain visible = 3 nodes
    expect(visibleSvg).toContain("3 nút");

    const fullSvg = renderAtlasToSvg(
      graph,
      { title: "Tài liệu kiểm thử thu gọn", format: "pdf" },
      { includeCollapsed: true },
    );
    expect(fullSvg).toContain('data-node-id="con_1"');
    expect(fullSvg).toContain('data-node-id="evi_1"');
    expect(fullSvg).toContain("6 nút");
  });

  it("supports zoomTier levels (macro, meso, micro) and handles Instant Demo & empty graphs", () => {
    const demo = createInstantDemoBundle();
    const macroSvg = renderAtlasToSvg(demo.graph, demo.document, {
      zoomTier: "macro",
    });
    const mesoSvg = renderAtlasToSvg(demo.graph, demo.document, {
      zoomTier: "meso",
    });
    const microSvg = renderAtlasToSvg(demo.graph, demo.document, {
      zoomTier: "micro",
    });

    expect(macroSvg).not.toContain("NaN");
    expect(mesoSvg).toContain("[sl. 01]");
    expect(microSvg.length).toBeGreaterThan(macroSvg.length);

    // Empty graph fallback must still be valid SVG with zero NaN
    const emptySvg = renderAtlasToSvg(
      { ...demo.graph, nodes: [], edges: [] },
      demo.document,
    );
    expect(emptySvg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(emptySvg).not.toContain("NaN");
  });

  it("computes Retina 2x PNG dimensions with safe 8192px upper bound", () => {
    const normal = computePngTargetDimensions(1400, 900, 2);
    expect(normal).toEqual({ width: 2800, height: 1800, scale: 2 });

    const huge = computePngTargetDimensions(6000, 3000, 2, 8192);
    expect(huge.width).toBe(8192);
    expect(huge.height).toBe(4096);
    expect(huge.width).toBeLessThanOrEqual(8192);
    expect(huge.height).toBeLessThanOrEqual(8192);
  });
});

describe("v1.3 — Obsidian JSON Canvas 1.0 Export (src/lib/io/export-canvas.ts)", () => {
  it("exports valid JSON Canvas 1.0 structure with integer geometry, directional sides, colors, and clean Markdown", () => {
    const graph = makeDirectionalTestGraph();
    const raw = exportAtlasToObsidianCanvas(graph, {
      title: "Tài liệu kiểm thử Canvas",
      format: "pdf",
    });
    const parsed = JSON.parse(raw) as ReturnType<typeof buildObsidianCanvasData>;

    expect(Array.isArray(parsed.nodes)).toBe(true);
    expect(Array.isArray(parsed.edges)).toBe(true);
    expect(parsed.nodes.length).toBe(graph.nodes.length);
    expect(parsed.edges.length).toBe(graph.edges.length);

    const validColorPattern = /^([1-6]|#[0-9A-Fa-f]{6})$/;
    for (const node of parsed.nodes) {
      expect(node.type).toBe("text");
      expect(Number.isInteger(node.x) && Number.isFinite(node.x)).toBe(true);
      expect(Number.isInteger(node.y) && Number.isFinite(node.y)).toBe(true);
      expect(Number.isInteger(node.width) && node.width > 0).toBe(true);
      expect(Number.isInteger(node.height) && node.height > 0).toBe(true);
      expect(node.text.startsWith("### ")).toBe(true);
      if (node.color !== undefined) {
        expect(node.color).toMatch(validColorPattern);
      }
    }

    // Verify Markdown content on rich concept node
    const conNode = parsed.nodes.find((n) => n.id === "con_1");
    expect(conNode).toBeDefined();
    expect(conNode?.text).toContain("### Đồ thị tri thức");
    expect(conNode?.text).toContain("- Giữ nguyên vị trí ghim của người dùng");
    expect(conNode?.text).toContain("> ");
    expect(conNode?.text).toContain("p. 2");

    // Verify directional sides on edges:
    // Horizontal right flow: root (0,0) -> sec_1 (420,0) => right -> left
    const horizRight = parsed.edges.find((e) => e.id === "e_root_sec1");
    expect(horizRight?.fromSide).toBe("right");
    expect(horizRight?.toSide).toBe("left");

    // Horizontal reverse flow: con_1 (840,0) -> root (0,0) => left -> right
    const horizLeft = parsed.edges.find((e) => e.id === "e_con_refs_sec");
    expect(horizLeft?.fromSide).toBe("left");
    expect(horizLeft?.toSide).toBe("right");
    expect(horizLeft?.label).toBe("THAM CHIẾU");
    expect(horizLeft?.color).toMatch(validColorPattern);

    // Vertical downward flow: con_1 (840,0) -> evi_1 (840,360) => bottom -> top
    const vertDown = parsed.edges.find((e) => e.id === "e_con1_evi1");
    expect(vertDown?.fromSide).toBe("bottom");
    expect(vertDown?.toSide).toBe("top");

    // Vertical upward flow: evi_1 (840,360) -> con_1 (840,0) => top -> bottom
    const vertUp = parsed.edges.find((e) => e.id === "e_evi_supports_con");
    expect(vertUp?.fromSide).toBe("top");
    expect(vertUp?.toSide).toBe("bottom");
    expect(vertUp?.label).toBe("CHỨNG MINH");
  });

  it("never emits edges pointing to collapsed/hidden nodes", () => {
    const graph: AtlasGraphRecord = {
      ...makeDirectionalTestGraph(),
      collapsedNodeIds: ["sec_1"],
    };

    const data = buildObsidianCanvasData(graph, {
      title: "Canvas thu gọn",
      format: "pdf",
    });

    const nodeIds = new Set(data.nodes.map((n) => n.id));
    expect(nodeIds.has("sec_1")).toBe(true);
    expect(nodeIds.has("con_1")).toBe(false);
    expect(nodeIds.has("evi_1")).toBe(false);
    expect(nodeIds.has("q_1")).toBe(false);

    for (const edge of data.edges) {
      expect(nodeIds.has(edge.fromNode)).toBe(true);
      expect(nodeIds.has(edge.toNode)).toBe(true);
    }

    const fullData = buildObsidianCanvasData(
      graph,
      { title: "Canvas đầy đủ", format: "pdf" },
      { includeCollapsed: true },
    );
    expect(fullData.nodes.length).toBe(graph.nodes.length);
  });
});

describe("v1.3 — Anki CSV Export (src/lib/io/export-anki.ts)", () => {
  it("normalizes Anki tags without whitespace and deduplicates cleanly", () => {
    expect(normalizeAnkiTag("  ELK   Layout\t")).toBe("elk_layout");
    expect(normalizeAnkiTag("#Kiến trúc mạng")).toBe("kiến_trúc_mạng");
    expect(normalizeAnkiTag("   ")).toBe("");
  });

  it("exports UTF-8 BOM RFC 4180 CSV with parent context, bullet points, quotes, citations, and valid Anki tags", () => {
    const graph = makeDirectionalTestGraph();
    const csv = exportAtlasToAnkiCsv(graph, {
      title: "Tài liệu ôn tập Anki",
      format: "pdf",
    });

    // Starts with UTF-8 BOM for Excel & Anki Vietnamese safety
    expect(csv.startsWith("\uFEFF")).toBe(true);

    const rows = parseRfc4180Csv(csv);
    expect(rows[0]).toEqual(["Front", "Back", "Tags"]);

    // Study-worthy nodes: sec_1 (has summary+keyPoints), con_1, evi_1, q_1 = 4 cards
    // Excluded: root, sec_empty (blank summary + no keyPoints)
    const cards = buildAnkiFlashcards(graph, {
      title: "Tài liệu ôn tập Anki",
      format: "pdf",
    });
    expect(cards.length).toBe(4);
    expect(rows.length).toBe(1 + cards.length);

    // Check concept card with commas, double quotes, and embedded newlines
    const conRow = rows.find((r) => r[0].includes("Đồ thị tri thức"));
    expect(conRow).toBeDefined();
    // Front carries parent section context
    expect(conRow?.[0]).toContain("Chương 1: Nền tảng phân tích");
    expect(conRow?.[0]).toContain('"nhánh con"');
    // Back contains summary with newline, keyPoints bullets, verbatim excerpt, and [p. 2]
    expect(conRow?.[1]).toContain("\n");
    expect(conRow?.[1]).toContain('- Hỗ trợ dấu phẩy, ngoặc kép "Anki" chuẩn RFC 4180');
    expect(conRow?.[1]).toContain("Không gian hóa tài liệu dài");
    expect(conRow?.[1]).toContain("[p. 2]");

    // Tags: space-separated tokens, each tag has NO whitespace, includes mindatlas + kind + normalized node tags
    const tags = (conRow?.[2] ?? "").split(" ");
    expect(tags).toContain("mindatlas");
    expect(tags).toContain("concept");
    expect(tags).toContain("elk_layout");
    expect(tags).toContain("semantic_zoom");
    // No duplicate mindatlas tag and no empty tokens
    expect(tags.filter((t) => t === "mindatlas").length).toBe(1);
    for (const tag of tags) {
      expect(tag.length).toBeGreaterThan(0);
      expect(/\s/.test(tag)).toBe(false);
    }
  });

  it("respects collapsedNodeIds and formats PPTX [sl. XX] citations accurately", () => {
    const demo = createInstantDemoBundle();
    const firstSection = demo.graph.nodes.find((n) => n.data.kind === "section");
    expect(firstSection).toBeDefined();

    const fullCards = buildAnkiFlashcards(demo.graph, demo.document);
    const collapsedCards = buildAnkiFlashcards(
      { ...demo.graph, collapsedNodeIds: [firstSection!.id] },
      demo.document,
    );

    expect(collapsedCards.length).toBeLessThan(fullCards.length);
    const csv = exportAtlasToAnkiCsv(demo.graph, demo.document);
    expect(csv).toContain("[sl. 0");
  });
});

describe("v1.3 — Export filename helper extensions", () => {
  it("builds ASCII-safe filenames for all v1.3 export formats", () => {
    expect(buildExportFileName("Kiến trúc Tri thức", ".svg")).toBe(
      "kien-truc-tri-thuc.svg",
    );
    expect(buildExportFileName("Kiến trúc Tri thức", ".png")).toBe(
      "kien-truc-tri-thuc.png",
    );
    expect(buildExportFileName("Kiến trúc Tri thức", ".canvas")).toBe(
      "kien-truc-tri-thuc.canvas",
    );
    expect(buildExportFileName("Kiến trúc Tri thức", ".csv")).toBe(
      "kien-truc-tri-thuc.csv",
    );
  });
});
