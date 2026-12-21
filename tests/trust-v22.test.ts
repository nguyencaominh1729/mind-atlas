import { describe, expect, it } from "vitest";
import {
  clearStoredGeminiApiKey,
  GEMINI_BYOK_STORAGE_KEY,
  getStoredGeminiApiKey,
  getStoredGeminiApiKeyMode,
  setStoredGeminiApiKey,
  setStoredGeminiApiKeyMode,
  type ByokStorageAdapter,
} from "@/lib/ai/byok-storage";
import {
  cleanExcerptBoundary,
  detectDuplicateNodes,
} from "@/lib/ai/excerpt-quality";
import {
  buildCrossEdgeEvidenceComparison,
  classifyAnchorVerification,
  isWideUnitRange,
} from "@/lib/ai/verification";
import { createInstantDemoBundle } from "@/lib/demo/instant-demo";
import {
  createNodeFromSourceSelection,
  updateAtlasNodeReviewStatus,
} from "@/lib/graph/mutations";
import {
  exportAtlasToMarkdown,
  parseAtlasBackupJson,
  serializeAtlasBackup,
} from "@/lib/io/export-import";
import { buildSourceAnchorFromQuote } from "@/lib/parsers/anchor-aligner";
import {
  atlasGraphRecordSchema,
  atlasNodeDataSchema,
  sourceAnchorSchema,
  type AtlasDocument,
  type AtlasFlowEdge,
  type AtlasFlowNode,
  type DocumentUnit,
  type SourceAnchor,
} from "@/types/atlas";

function createMemoryStorage(initial: Record<string, string> = {}): ByokStorageAdapter & {
  dump(): Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

function makeNode(
  id: string,
  overrides?: Partial<AtlasFlowNode["data"]>,
): AtlasFlowNode {
  return {
    id,
    type: "atlas",
    position: { x: 0, y: 0 },
    data: {
      nodeId: id,
      documentId: "doc_v22",
      kind: "concept",
      title: `Khái niệm ${id}`,
      summary: `Tóm tắt cho nút ${id}.`,
      keyPoints: [],
      depth: 1,
      unitRange: [1, 1],
      anchors: [],
      tags: [],
      collapsed: false,
      descendantCount: 0,
      status: "ready",
      ...overrides,
    },
  };
}

function makeUnit(unitIndex: number, text: string): DocumentUnit {
  return {
    unitIndex,
    aspectRatio: 16 / 9,
    plainText: text,
    spans: [
      {
        text,
        start: 0,
        end: text.length,
        rect: { x: 0.08, y: 0.22, w: 0.78, h: 0.08 },
      },
    ],
  };
}

describe("v2.2 TDD — Citation Verification Classification (src/lib/ai/verification.ts)", () => {
  it("classifies exact, approximate, page, inferred, and unverified tiers truthfully from real anchor data", () => {
    const unit = makeUnit(
      4,
      "Thuật toán Anchor Aligner phía client so khớp chính xác chuỗi chuẩn hóa NFC bảo toàn dấu tiếng Việt.",
    );

    // 1) exact: real anchor-aligner exact match (rects + high confidence >= 0.90 + clear quote)
    const exactAnchor = buildSourceAnchorFromQuote({
      id: "anc_exact",
      documentId: "doc_1",
      unitKind: "pdf-page",
      unit,
      quote: "so khớp chính xác chuỗi chuẩn hóa NFC bảo toàn dấu tiếng Việt",
    });
    expect(exactAnchor).not.toBeNull();
    expect(classifyAnchorVerification(exactAnchor)).toBe("exact");

    // 2) approximate: has valid 0..1 rects but lower fuzzy similarity score
    const approxAnchor: SourceAnchor = {
      id: "anc_approx",
      documentId: "doc_1",
      unitKind: "pdf-page",
      unitIndex: 4,
      rects: [{ x: 0.08, y: 0.22, w: 0.6, h: 0.06 }],
      quote: "so khop chuoi chuan hoa bao toan dau Viet",
      confidence: 0.74,
      matchScore: 0.74,
    };
    expect(classifyAnchorVerification(approxAnchor)).toBe("approximate");

    // 3) page: page/slide-level reference without paragraph bounding box (or wide range)
    const pageOnlyAnchor: SourceAnchor = {
      id: "anc_page",
      documentId: "doc_1",
      unitKind: "pdf-page",
      unitIndex: 8,
      rects: [],
      quote: "",
      confidence: 0.5,
    };
    expect(classifyAnchorVerification(pageOnlyAnchor)).toBe("page");
    expect(
      classifyAnchorVerification(null, {
        nodeKind: "section",
        unitRange: [5, 15],
      }),
    ).toBe("page");

    // 4) inferred: AI synthesis node without direct verbatim quote or paragraph anchor
    expect(
      classifyAnchorVerification(null, {
        nodeKind: "concept",
        unitRange: [1, 4],
        verbatimExcerpt: "",
      }),
    ).toBe("inferred");
    expect(
      classifyAnchorVerification(null, {
        nodeKind: "question",
        unitRange: [2, 5],
      }),
    ).toBe("inferred");

    // 5) unverified: null without source OR claimed verbatim quote failed to align (rects=[], score=0)
    expect(classifyAnchorVerification(null)).toBe("unverified");
    const unmatchedAnchor: SourceAnchor = {
      id: "anc_unmatched",
      documentId: "doc_1",
      unitKind: "pdf-page",
      unitIndex: 4,
      rects: [],
      quote: "Đoạn trích dẫn AI bịa ra không hề xuất hiện trong tài liệu",
      confidence: 0,
    };
    expect(classifyAnchorVerification(unmatchedAnchor)).toBe("unverified");
    expect(
      classifyAnchorVerification(null, {
        nodeKind: "evidence",
        unitRange: [4, 4],
        verbatimExcerpt: "Câu trích dẫn không khớp được trang gốc",
      }),
    ).toBe("unverified");
  });

  it("detects wide multi-page ranges such as p. 5–15 accurately", () => {
    expect(isWideUnitRange([5, 15])).toBe(true);
    expect(isWideUnitRange([1, 6])).toBe(true);
    expect(isWideUnitRange([2, 3])).toBe(true);
    expect(isWideUnitRange([4, 4])).toBe(false);
    expect(isWideUnitRange(undefined)).toBe(false);
  });

  it("builds 2-way Cross-Atlas edge evidence comparison and flags insufficient evidence honestly", () => {
    const docA: AtlasDocument = {
      id: "doc_a",
      title: "Báo cáo A",
      fileName: "Bao-cao-A.pdf",
      format: "pdf",
      mimeType: "application/pdf",
      byteSize: 1024,
      contentHash: "a".repeat(64),
      unitCount: 10,
      language: "vi",
      parseStatus: "ready",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      outline: [],
    };
    const docB: AtlasDocument = {
      ...docA,
      id: "doc_b",
      title: "Báo cáo B",
      fileName: "Bao-cao-B.pdf",
      contentHash: "b".repeat(64),
    };

    const nodeA = makeNode("con_a", {
      title: "Tăng trưởng 18% trong năm 2025",
      verbatimExcerpt: "Doanh thu quý IV tăng trưởng 18% nhờ tối ưu quy trình —",
      unitRange: [3, 3],
      anchors: [
        {
          id: "anc_a",
          documentId: "doc_a",
          documentTitle: "Báo cáo A",
          unitKind: "pdf-page",
          unitIndex: 3,
          rects: [{ x: 0.1, y: 0.2, w: 0.7, h: 0.05 }],
          quote: "Doanh thu quý IV tăng trưởng 18% nhờ tối ưu quy trình —",
          confidence: 0.98,
        },
      ],
    });
    const nodeBVerified = makeNode("con_b", {
      title: "Tăng trưởng chững lại còn 9%",
      verbatimExcerpt: "Báo cáo kiểm toán ghi nhận mức tăng trưởng thực tế chỉ đạt 9%.",
      unitRange: [7, 7],
      anchors: [
        {
          id: "anc_b",
          documentId: "doc_b",
          documentTitle: "Báo cáo B",
          unitKind: "pdf-page",
          unitIndex: 7,
          rects: [{ x: 0.1, y: 0.4, w: 0.7, h: 0.05 }],
          quote: "Báo cáo kiểm toán ghi nhận mức tăng trưởng thực tế chỉ đạt 9%.",
          confidence: 0.96,
        },
      ],
    });
    const nodeBUnverified = makeNode("con_b_unverified", {
      title: "Nhận định chưa có trích dẫn gốc",
      verbatimExcerpt: "",
      unitRange: [5, 12],
      anchors: [],
    });

    const contrastEdge: AtlasFlowEdge = {
      id: "e_contrast",
      type: "semantic",
      source: "con_a",
      target: "con_b",
      data: { relation: "contrasts", label: "mâu thuẫn số liệu", confidence: 0.91 },
    };

    const verifiedComparison = buildCrossEdgeEvidenceComparison({
      edge: contrastEdge,
      nodes: [nodeA, nodeBVerified],
      sourceDocuments: [docA, docB],
    });
    expect(verifiedComparison).not.toBeNull();
    expect(verifiedComparison?.relationLabel).toBe("Mâu thuẫn");
    expect(verifiedComparison?.hasSufficientEvidence).toBe(true);
    expect(verifiedComparison?.insufficientEvidenceNote).toBeNull();
    expect(verifiedComparison?.sideA.excerpt).not.toMatch(/—$/);
    expect(verifiedComparison?.sideA.verificationTier).toBe("exact");
    expect(verifiedComparison?.sideB.verificationTier).toBe("exact");

    const weakEdge: AtlasFlowEdge = {
      id: "e_contrast_weak",
      type: "semantic",
      source: "con_a",
      target: "con_b_unverified",
      data: { relation: "contrasts", label: "mâu thuẫn", confidence: 0.7 },
    };
    const weakComparison = buildCrossEdgeEvidenceComparison({
      edge: weakEdge,
      nodes: [nodeA, nodeBUnverified],
      sourceDocuments: [docA, docB],
    });
    expect(weakComparison).not.toBeNull();
    expect(weakComparison?.hasSufficientEvidence).toBe(false);
    expect(weakComparison?.insufficientEvidenceNote).toContain(
      "Chưa đủ căn cứ đối chiếu",
    );
  });
});

describe("v2.2 TDD — Excerpt Quality Guards & Duplicate Detection (src/lib/ai/excerpt-quality.ts)", () => {
  it("cleans dangling punctuation (—, :, ,, ;, (), etc.), avoids mid-word Vietnamese splits, and preserves complete sentences", () => {
    const completeSentence =
      "Toàn bộ quá trình trích xuất PDF và PPTX diễn ra 100% tại trình duyệt.";
    expect(cleanExcerptBoundary(completeSentence)).toBe(completeSentence);

    // Dangling em-dash / colon / comma / semicolon / open paren
    const cleanedDash = cleanExcerptBoundary(
      "Những khái niệm ban đầu còn xa lạ —",
    );
    expect(cleanedDash).toBe("Những khái niệm ban đầu còn xa lạ…");
    expect(cleanedDash).not.toMatch(/[—–:,;(]$/);

    expect(cleanExcerptBoundary("Các trụ cột kiến trúc bao gồm:")).toBe(
      "Các trụ cột kiến trúc bao gồm…",
    );
    expect(cleanExcerptBoundary("Khi triển khai trên dữ liệu lớn,")).toBe(
      "Khi triển khai trên dữ liệu lớn…",
    );
    expect(cleanExcerptBoundary("Đánh giá theo tiêu chuẩn quốc tế (")).toBe(
      "Đánh giá theo tiêu chuẩn quốc tế…",
    );
    expect(cleanExcerptBoundary("…nhiều khái niệm còn xa lạ —…")).toBe(
      "…nhiều khái niệm còn xa lạ…",
    );

    // Prefer nearest complete sentence boundary when truncating multi-sentence text
    const multiSentence =
      "Hệ thống lưu trữ toàn bộ tài liệu gốc tại IndexedDB trên trình duyệt. Phần còn lại giải thích các tùy chọn mở rộng và kịch bản sao lưu ngoại tuyến rất dài cho người dùng.";
    const cutAtSentence = cleanExcerptBoundary(multiSentence, 105);
    expect(cutAtSentence).toBe(
      "Hệ thống lưu trữ toàn bộ tài liệu gốc tại IndexedDB trên trình duyệt.",
    );

    // Never splits a Vietnamese word with diacritics when truncating mid-sentence
    const longSingleSentence =
      "Thuật toán căn chỉnh trích dẫn tiếng Việt bảo toàn nguyên vẹn dấu thanh trên mọi trang tài liệu nghiên cứu";
    const truncated = cleanExcerptBoundary(longSingleSentence, 48);
    expect(truncated.length).toBeLessThanOrEqual(48);
    expect(truncated.endsWith("…")).toBe(true);
    const withoutEllipsis = truncated.slice(0, -1);
    const lastWord = withoutEllipsis.split(" ").pop() ?? "";
    const originalWords = longSingleSentence.split(" ");
    expect(originalWords).toContain(lastWord);
  });

  it("detects duplicate Vietnamese nodes (with or without diacritics) without false positives on distinct topics", () => {
    const nodes: AtlasFlowNode[] = [
      makeNode("n1", {
        title: "Cơ chế lưu trữ cục bộ bằng IndexedDB",
        summary: "Lưu toàn bộ tệp PDF và đồ thị tri thức trực tiếp trong trình duyệt.",
      }),
      makeNode("n2", {
        title: "Co che luu tru cuc bo bang IndexedDB",
        summary: "Luu toan bo tep PDF va do thi tri thuc truc tiep trong trinh duyet.",
      }),
      makeNode("n3", {
        title: "Thu phóng ngữ nghĩa 3 tầng Macro Meso Micro",
        summary: "Tự động điều chỉnh mật độ thông tin hiển thị theo tỷ lệ thu phóng bản đồ.",
      }),
      makeNode("n4", {
        title: "Bảo mật khóa API cá nhân theo phiên trình duyệt",
        summary: "Cho phép lưu Gemini API Key trong sessionStorage và xóa ngay khi đóng tab.",
      }),
    ];

    const snapshotIds = nodes.map((n) => n.id);
    const report = detectDuplicateNodes(nodes);

    // Non-destructive
    expect(nodes.map((n) => n.id)).toEqual(snapshotIds);

    expect(report.pairs.length).toBe(1);
    expect([report.pairs[0].nodeIdA, report.pairs[0].nodeIdB].sort()).toEqual([
      "n1",
      "n2",
    ]);
    expect(report.byNodeId.n1?.matchedNodeIds).toContain("n2");
    expect(report.byNodeId.n2?.matchedNodeIds).toContain("n1");
    expect(report.byNodeId.n3).toBeUndefined();
    expect(report.byNodeId.n4).toBeUndefined();
  });
});

describe("v2.2 TDD — BYOK Session/Local Storage & Export Secret Audit", () => {
  it("switches cleanly between localStorage and sessionStorage, keeps legacy compatibility, and wipes both on clear", () => {
    const local = createMemoryStorage({
      [GEMINI_BYOK_STORAGE_KEY]: "AIzaLegacyStoredKey123456",
    });
    const session = createMemoryStorage();
    const storages = { localStorage: local, sessionStorage: session };

    // Backward compatibility: legacy localStorage key is detected automatically
    expect(getStoredGeminiApiKey(storages)).toBe("AIzaLegacyStoredKey123456");
    expect(getStoredGeminiApiKeyMode(storages)).toBe("local");

    // Switch local -> session migrates key and deletes from localStorage
    const toSession = setStoredGeminiApiKeyMode("session", storages);
    expect(toSession.mode).toBe("session");
    expect(toSession.migrated).toBe(true);
    expect(local.getItem(GEMINI_BYOK_STORAGE_KEY)).toBeNull();
    expect(session.getItem(GEMINI_BYOK_STORAGE_KEY)).toBe(
      "AIzaLegacyStoredKey123456",
    );
    expect(getStoredGeminiApiKey(storages)).toBe("AIzaLegacyStoredKey123456");
    expect(getStoredGeminiApiKeyMode(storages)).toBe("session");

    // Save a new key explicitly in sessionStorage
    setStoredGeminiApiKey("AQ.SessionOnlySecret98765", "session", storages);
    expect(session.getItem(GEMINI_BYOK_STORAGE_KEY)).toBe(
      "AQ.SessionOnlySecret98765",
    );
    expect(local.getItem(GEMINI_BYOK_STORAGE_KEY)).toBeNull();

    // Switch session -> local migrates back cleanly
    const toLocal = setStoredGeminiApiKeyMode("local", storages);
    expect(toLocal.mode).toBe("local");
    expect(toLocal.migrated).toBe(true);
    expect(local.getItem(GEMINI_BYOK_STORAGE_KEY)).toBe(
      "AQ.SessionOnlySecret98765",
    );
    expect(session.getItem(GEMINI_BYOK_STORAGE_KEY)).toBeNull();

    // Clear removes from BOTH storages even if both somehow held keys
    session.setItem(GEMINI_BYOK_STORAGE_KEY, "AQ.LeftoverKey99999");
    clearStoredGeminiApiKey(storages);
    expect(local.getItem(GEMINI_BYOK_STORAGE_KEY)).toBeNull();
    expect(session.getItem(GEMINI_BYOK_STORAGE_KEY)).toBeNull();
    expect(getStoredGeminiApiKey(storages)).toBeNull();
  });

  it("never leaks Gemini API keys into JSON or Markdown workspace exports even when a key is active in storage", () => {
    const secretKey = "AIzaSyMindAtlasTopSecretKey9988776655";
    const sessionSecret = "AQ.AbCdMindAtlasSessionSecret11223344";
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    setStoredGeminiApiKey(secretKey, "local", {
      localStorage: local,
      sessionStorage: session,
    });
    setStoredGeminiApiKey(sessionSecret, "session", {
      localStorage: local,
      sessionStorage: session,
    });

    const cleanDoc: AtlasDocument = {
      id: "doc_secret_audit",
      title: "Báo cáo Tài chính Q4",
      fileName: "Bao-cao-Q4.pdf",
      format: "pdf",
      mimeType: "application/pdf",
      byteSize: 4096,
      contentHash: "d".repeat(64),
      unitCount: 1,
      language: "vi",
      parseStatus: "ready",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      outline: [],
    };
    const cleanUnits = [makeUnit(1, "Doanh thu quý IV tăng trưởng ổn định 18% so với cùng kỳ.")];
    const cleanGraph = {
      documentId: cleanDoc.id,
      version: 1,
      nodes: [
        makeNode("root_audit", {
          documentId: cleanDoc.id,
          kind: "root",
          title: "Báo cáo Tài chính Q4",
          summary: "Tổng quan tăng trưởng doanh thu quý IV.",
          verbatimExcerpt: "Doanh thu quý IV tăng trưởng ổn định 18% so với cùng kỳ.",
        }),
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 0.85 },
      collapsedNodeIds: [],
      updatedAt: 1700000000000,
    };

    const jsonExport = serializeAtlasBackup({
      document: cleanDoc,
      units: cleanUnits,
      graph: cleanGraph,
      exportedAt: "2026-12-21T00:00:00.000Z",
    });
    const markdownExport = exportAtlasToMarkdown({
      document: cleanDoc,
      graph: cleanGraph,
      exportedAt: "2026-12-21T00:00:00.000Z",
    });

    for (const output of [jsonExport, markdownExport]) {
      expect(output).not.toContain(secretKey);
      expect(output).not.toContain(sessionSecret);
      expect(output).not.toContain("x-gemini-api-key");
      expect(output).not.toContain('"apiKey"');
    }
  });
});

describe("v2.2 TDD — Zod v4 Backward Compatibility & Review Status Mutations", () => {
  it("parses legacy v1.0–v2.1 anchors, nodes, graphs, and backups without verificationTier/matchScore/reviewStatus", () => {
    const legacyAnchor = {
      id: "anc_v1_legacy",
      unitKind: "pdf-page",
      unitIndex: 2,
      rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.04 }],
      quote: "Legacy verbatim quote from v1.0",
      confidence: 0.94,
    };
    expect(() => sourceAnchorSchema.parse(legacyAnchor)).not.toThrow();

    const legacyNodeData = {
      nodeId: "n_legacy",
      documentId: "doc_legacy",
      kind: "concept",
      title: "Legacy Concept",
      summary: "Summary without v2.2 reviewStatus",
      keyPoints: ["Point 1"],
      depth: 1,
      unitRange: [1, 2],
      anchors: [legacyAnchor],
      tags: ["v1"],
      collapsed: false,
      descendantCount: 0,
      status: "ready",
    };
    expect(() => atlasNodeDataSchema.parse(legacyNodeData)).not.toThrow();

    const legacyGraph = {
      documentId: "doc_legacy",
      version: 1,
      nodes: [
        {
          id: "n_legacy",
          type: "atlas",
          position: { x: 10, y: 20 },
          data: legacyNodeData,
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 0.85 },
      updatedAt: 1700000000000,
    };
    expect(() => atlasGraphRecordSchema.parse(legacyGraph)).not.toThrow();

    const legacyBackupJson = JSON.stringify({
      schemaVersion: 1,
      exportedAt: "2026-01-15T10:00:00.000Z",
      document: {
        id: "doc_legacy",
        title: "Legacy Doc",
        fileName: "legacy.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        byteSize: 2048,
        contentHash: "c".repeat(64),
        unitCount: 2,
        language: "vi",
        parseStatus: "ready",
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        outline: [],
      },
      units: [makeUnit(1, "Trang 1"), makeUnit(2, "Legacy verbatim quote from v1.0")],
      graph: legacyGraph,
    });
    const parsedBackup = parseAtlasBackupJson(legacyBackupJson);
    expect(parsedBackup.ok).toBe(true);

    // Also accepts new v2.2 optional fields
    expect(() =>
      sourceAnchorSchema.parse({
        ...legacyAnchor,
        verificationTier: "exact",
        matchScore: 0.94,
      }),
    ).not.toThrow();
    expect(() =>
      atlasNodeDataSchema.parse({
        ...legacyNodeData,
        reviewStatus: "verified",
      }),
    ).not.toThrow();
  });

  it("defaults manual Source Reader selection nodes to reviewStatus='verified' and updates reviewStatus immutably", () => {
    const demo = createInstantDemoBundle();
    const slide2 = demo.units.find((u) => u.unitIndex === 2)!;
    const excerpt =
      "Cơ sở dữ liệu IndexedDB thông qua Dexie lưu trữ tệp gốc, danh sách trang đã phân tích";

    const created = createNodeFromSourceSelection({
      graph: demo.graph,
      documentId: demo.document.id,
      unit: slide2,
      unitKind: "pptx-slide",
      selectedText: excerpt,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.node.data.reviewStatus).toBe("verified");

    const updated = updateAtlasNodeReviewStatus(
      created.graph,
      demo.graph.nodes[0].id,
      "needs_edit",
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(
      updated.graph.nodes.find((n) => n.id === demo.graph.nodes[0].id)?.data
        .reviewStatus,
    ).toBe("needs_edit");
    expect(() => atlasGraphRecordSchema.parse(updated.graph)).not.toThrow();
  });
});
