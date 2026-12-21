import { describe, expect, it } from "vitest";
import { POST as analyzePost } from "@/app/api/analyze/route";
import { mergeExpandedSubgraph } from "@/lib/ai/graph-merge";
import {
  DEFAULT_GEMINI_MODEL_ID,
  resolveAuthorizedGeminiModelId,
  type AtlasSynthesisBatch,
} from "@/lib/ai/schemas";
import { createInstantDemoBundle, INSTANT_DEMO_DOCUMENT_ID } from "@/lib/demo/instant-demo";
import {
  exportAtlasToMarkdown,
  MINDATLAS_BACKUP_SCHEMA_VERSION,
  parseAtlasBackupJson,
  serializeAtlasBackup,
} from "@/lib/io/export-import";
import {
  computeVisibleGraph,
  findNextCanvasNode,
  toggleCollapsedNodeId,
} from "@/lib/layout/subtree";
import {
  normalizeVietnameseText,
  searchAtlasNodes,
} from "@/lib/search/node-search";
import {
  atlasGraphRecordSchema,
  atlasNodeDataSchema,
  type AtlasFlowEdge,
  type AtlasFlowNode,
  type AtlasGraphRecord,
} from "@/types/atlas";

function makeNode(
  id: string,
  overrides?: Omit<Partial<AtlasFlowNode>, "data"> & {
    data?: Partial<AtlasFlowNode["data"]>;
  },
): AtlasFlowNode {
  const { data: dataOverrides, ...nodeOverrides } = overrides ?? {};
  return {
    id,
    type: "atlas",
    position: { x: 0, y: 0 },
    ...nodeOverrides,
    data: {
      nodeId: id,
      documentId: "doc_test",
      kind: "concept",
      title: `Title ${id}`,
      summary: `Summary for ${id}`,
      keyPoints: ["Điểm chính 1"],
      depth: 1,
      unitRange: [1, 2],
      anchors: [],
      tags: ["test"],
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
    data: {
      relation,
      ...(label ? { label } : {}),
      confidence: 1,
    },
  };
}

describe("Stage 4 — Zod v4 Dexie backward compatibility", () => {
  it("accepts Stage 1-3 AtlasGraphRecord without collapsedNodeIds and node data without collapsed", () => {
    const legacyNodeData = atlasNodeDataSchema.parse({
      nodeId: "n_legacy",
      documentId: "doc_legacy",
      kind: "concept",
      title: "Legacy Node",
      summary: "Stored in Stage 2",
      keyPoints: [],
      depth: 2,
      unitRange: [1, 1],
      anchors: [],
      tags: [],
      descendantCount: 0,
      status: "ready",
    });
    expect(legacyNodeData.collapsed).toBe(false);

    const legacyGraph = atlasGraphRecordSchema.parse({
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
    });
    expect(legacyGraph.collapsedNodeIds).toBeUndefined();
  });
});

describe("Stage 4 — mergeExpandedSubgraph (non-destructive deep drilldown)", () => {
  it("remaps colliding IDs, preserves existing nodes & pinnedPosition, wires hierarchy from focusNodeId, and recomputes depth & descendantCount", () => {
    const baseGraph: AtlasGraphRecord = {
      documentId: "doc_test",
      version: 2,
      viewport: { x: 10, y: 20, zoom: 0.8 },
      collapsedNodeIds: ["sec_1"],
      updatedAt: 1700000000000,
      nodes: [
        makeNode("root_0", {
          position: { x: 0, y: 100 },
          data: { kind: "root", depth: 0, descendantCount: 2, pinnedPosition: true },
        }),
        makeNode("sec_1", {
          position: { x: 400, y: 100 },
          data: {
            kind: "section",
            depth: 1,
            descendantCount: 1,
            collapsed: true,
            pinnedPosition: true,
          },
        }),
        makeNode("con_1", {
          position: { x: 800, y: 120 },
          data: { kind: "concept", depth: 2, descendantCount: 0, pinnedPosition: true },
        }),
      ],
      edges: [
        makeEdge("e_root_sec1", "root_0", "sec_1", "hierarchy"),
        makeEdge("e_sec1_con1", "sec_1", "con_1", "hierarchy"),
      ],
    };

    const expandedBatch: AtlasSynthesisBatch = {
      documentLanguage: "vi",
      nodes: [
        {
          // Deliberately collides with existing `con_1`
          id: "con_1",
          parentId: "sec_1",
          kind: "concept",
          title: "Cơ chế căn chỉnh sâu",
          summary: "Phân tích chi tiết thuật toán khớp chuỗi trích dẫn.",
          keyPoints: ["Khớp chính xác trước", "Fallback theo token"],
          unitIndex: 2,
          unitEndIndex: 2,
          verbatimQuote: "Thuật toán căn chỉnh sử dụng tọa độ chuẩn hóa",
          tags: ["aligner"],
        },
        {
          // Child pointing to the colliding `con_1` inside this batch
          id: "ev_deep_1",
          parentId: "con_1",
          kind: "evidence",
          title: "Bằng chứng thực nghiệm",
          summary: "Độ chính xác đạt 98% trên PDF đa cột.",
          keyPoints: ["98% trên cột kép"],
          unitIndex: 2,
          unitEndIndex: 2,
          verbatimQuote: "Độ chính xác đạt 98% trên tài liệu hai cột",
          tags: ["benchmark"],
        },
        {
          // Orphan node with null parentId -> must auto-link via hierarchy from focusNodeId (`sec_1`)
          id: "q_deep_1",
          parentId: null,
          kind: "question",
          title: "Giới hạn của PDF scan là gì?",
          summary: "Cần OCR cục bộ trong V2 nếu trang chỉ có ảnh.",
          keyPoints: ["Chưa hỗ trợ OCR V1"],
          unitIndex: 2,
          unitEndIndex: 2,
          verbatimQuote: "Tài liệu quét ảnh không có lớp văn bản nhúng",
          tags: ["ocr"],
        },
      ],
      edges: [
        {
          id: "e_sec1_con1", // Collides with existing edge id!
          source: "sec_1",
          target: "con_1",
          relation: "hierarchy",
          label: null,
          confidence: 1,
        },
        {
          id: "e_con1_ev1",
          source: "con_1",
          target: "ev_deep_1",
          relation: "hierarchy",
          label: null,
          confidence: 1,
        },
        {
          id: "e_ev1_q1",
          source: "ev_deep_1",
          target: "q_deep_1",
          relation: "supports",
          label: "CỦNG CỐ",
          confidence: 0.9,
        },
      ],
    };

    const result = mergeExpandedSubgraph(baseGraph, expandedBatch, "sec_1");

    // 1. Existing 3 nodes preserved + 3 new nodes added = 6 nodes total
    expect(result.graph.nodes).toHaveLength(6);
    expect(result.addedNodeIds).toHaveLength(3);

    // 2. Colliding `con_1` was remapped to a fresh ID; original `con_1` untouched with pinnedPosition
    const remappedCon1Id = result.idRemap["con_1"];
    expect(remappedCon1Id).toBeTruthy();
    expect(remappedCon1Id).not.toBe("con_1");

    const origRoot = result.graph.nodes.find((n) => n.id === "root_0")!;
    const origSec1 = result.graph.nodes.find((n) => n.id === "sec_1")!;
    const origCon1 = result.graph.nodes.find((n) => n.id === "con_1")!;
    expect(origRoot.position).toEqual({ x: 0, y: 100 });
    expect(origRoot.data.pinnedPosition).toBe(true);
    expect(origSec1.position).toEqual({ x: 400, y: 100 });
    expect(origSec1.data.pinnedPosition).toBe(true);
    expect(origCon1.position).toEqual({ x: 800, y: 120 });
    expect(origCon1.data.pinnedPosition).toBe(true);
    expect(origCon1.data.title).toBe("Title con_1");

    // 3. Focus node was uncollapsed automatically when expanded
    expect(origSec1.data.collapsed).toBe(false);
    expect(result.graph.collapsedNodeIds ?? []).not.toContain("sec_1");

    // 4. Edges remapped cleanly and orphan `q_deep_1` got a hierarchy edge from `sec_1`
    const edgeToRemapped = result.graph.edges.find(
      (e) =>
        e.source === "sec_1" &&
        e.target === remappedCon1Id &&
        e.data?.relation === "hierarchy",
    );
    expect(edgeToRemapped).toBeDefined();

    const edgeRemappedToEv = result.graph.edges.find(
      (e) =>
        e.source === remappedCon1Id &&
        e.target === "ev_deep_1" &&
        e.data?.relation === "hierarchy",
    );
    expect(edgeRemappedToEv).toBeDefined();

    const edgeToOrphan = result.graph.edges.find(
      (e) =>
        e.source === "sec_1" &&
        e.target === "q_deep_1" &&
        e.data?.relation === "hierarchy",
    );
    expect(edgeToOrphan).toBeDefined();

    // Original edge IDs preserved & no duplicate edge IDs
    const edgeIds = result.graph.edges.map((e) => e.id);
    expect(new Set(edgeIds).size).toBe(edgeIds.length);
    expect(edgeIds).toContain("e_sec1_con1");

    // 5. Depths & descendantCounts recomputed accurately
    const remappedNode = result.graph.nodes.find((n) => n.id === remappedCon1Id)!;
    const evNode = result.graph.nodes.find((n) => n.id === "ev_deep_1")!;
    const qNode = result.graph.nodes.find((n) => n.id === "q_deep_1")!;
    expect(remappedNode.data.depth).toBe(2);
    expect(evNode.data.depth).toBe(3);
    expect(qNode.data.depth).toBe(2);

    expect(remappedNode.data.descendantCount).toBe(1);
    expect(origSec1.data.descendantCount).toBe(4); // con_1 + remappedCon1 + ev_deep_1 + q_deep_1
    expect(origRoot.data.descendantCount).toBe(5); // sec_1 + its 4 descendants

    // 6. Base graph was not mutated
    expect(baseGraph.nodes).toHaveLength(3);
    expect(baseGraph.edges).toHaveLength(2);
  });
});

describe("Stage 4 — computeVisibleGraph & subtree collapse/expand", () => {
  it("hides hierarchy descendants of collapsed nodes, counts hidden descendants, preserves pinnedPosition on restore, and handles cycles safely", () => {
    const nodes: AtlasFlowNode[] = [
      makeNode("root_0", { position: { x: 0, y: 0 }, data: { kind: "root", depth: 0 } }),
      makeNode("sec_1", { position: { x: 360, y: 0 }, data: { kind: "section", depth: 1 } }),
      makeNode("con_1", {
        position: { x: 720, y: -60 },
        data: { kind: "concept", depth: 2, pinnedPosition: true },
      }),
      makeNode("ev_1", {
        position: { x: 1080, y: -60 },
        data: { kind: "evidence", depth: 3, pinnedPosition: true },
      }),
      makeNode("sec_2", { position: { x: 360, y: 240 }, data: { kind: "section", depth: 1 } }),
    ];

    const edges: AtlasFlowEdge[] = [
      makeEdge("e1", "root_0", "sec_1", "hierarchy"),
      makeEdge("e2", "sec_1", "con_1", "hierarchy"),
      makeEdge("e3", "con_1", "ev_1", "hierarchy"),
      // Malicious cycle back to sec_1 to verify cycle guard
      makeEdge("e_cycle", "ev_1", "sec_1", "hierarchy"),
      makeEdge("e4", "root_0", "sec_2", "hierarchy"),
      // Semantic cross-link from hidden node to visible node
      makeEdge("e_ref", "con_1", "sec_2", "references"),
    ];

    const collapsed = computeVisibleGraph(nodes, edges, ["sec_1"]);

    // `sec_1` itself remains visible; `con_1` and `ev_1` are hidden
    expect(collapsed.nodes.map((n) => n.id)).toEqual(["root_0", "sec_1", "sec_2"]);
    expect(collapsed.hiddenNodeIds.has("con_1")).toBe(true);
    expect(collapsed.hiddenNodeIds.has("ev_1")).toBe(true);
    expect(collapsed.hiddenNodeIds.has("sec_1")).toBe(false);
    expect(collapsed.hiddenCountByParent.get("sec_1")).toBe(2);

    const visibleSec1 = collapsed.nodes.find((n) => n.id === "sec_1")!;
    expect(visibleSec1.data.collapsed).toBe(true);

    // Edges connected to hidden nodes are removed
    expect(collapsed.edges.map((e) => e.id)).toEqual(["e1", "e4"]);

    // Expand `sec_1` back -> `con_1` & `ev_1` return with exact coordinates and pinnedPosition
    const nextCollapsedIds = toggleCollapsedNodeId(["sec_1"], "sec_1");
    expect(nextCollapsedIds).toEqual([]);

    const expanded = computeVisibleGraph(nodes, edges, nextCollapsedIds);
    expect(expanded.nodes).toHaveLength(5);
    const restoredCon1 = expanded.nodes.find((n) => n.id === "con_1")!;
    const restoredEv1 = expanded.nodes.find((n) => n.id === "ev_1")!;
    expect(restoredCon1.position).toEqual({ x: 720, y: -60 });
    expect(restoredCon1.data.pinnedPosition).toBe(true);
    expect(restoredEv1.position).toEqual({ x: 1080, y: -60 });
    expect(restoredEv1.data.pinnedPosition).toBe(true);
  });

  it("navigates visible nodes predictably with Arrow keys (parent/child/sibling/spatial)", () => {
    const nodes: AtlasFlowNode[] = [
      makeNode("root_0", { position: { x: 0, y: 120 }, data: { kind: "root", depth: 0 } }),
      makeNode("sec_1", { position: { x: 360, y: 0 }, data: { kind: "section", depth: 1 } }),
      makeNode("sec_2", { position: { x: 360, y: 240 }, data: { kind: "section", depth: 1 } }),
    ];
    const edges: AtlasFlowEdge[] = [
      makeEdge("e1", "root_0", "sec_1", "hierarchy"),
      makeEdge("e2", "root_0", "sec_2", "hierarchy"),
    ];

    expect(findNextCanvasNode(nodes, edges, "root_0", "right")).toBe("sec_1");
    expect(findNextCanvasNode(nodes, edges, "sec_1", "down")).toBe("sec_2");
    expect(findNextCanvasNode(nodes, edges, "sec_2", "up")).toBe("sec_1");
    expect(findNextCanvasNode(nodes, edges, "sec_2", "left")).toBe("root_0");
  });
});

describe("Stage 4 — searchAtlasNodes (Vietnamese NFD diacritic-insensitive search)", () => {
  it("normalizes Vietnamese diacritics including đ/Đ and matches queries accurately", () => {
    expect(normalizeVietnameseText("Tiền xử lý dữ liệu")).toBe("tien xu ly du lieu");
    expect(normalizeVietnameseText("Đào sâu Kiến trúc Không gian")).toBe(
      "dao sau kien truc khong gian",
    );

    const nodes: AtlasFlowNode[] = [
      makeNode("n1", {
        data: {
          title: "Tiền xử lý dữ liệu đầu vào",
          summary: "Chuẩn hóa văn bản và loại bỏ nhiễu ký tự.",
          tags: ["preprocessing"],
          unitRange: [1, 3],
        },
      }),
      makeNode("n2", {
        data: {
          title: "Kiến trúc Tri thức Không gian",
          summary: "Bản đồ đồ thị kết nối hai chiều với tài liệu nguồn.",
          tags: ["architecture"],
          unitRange: [4, 6],
        },
      }),
    ];

    const hits1 = searchAtlasNodes(nodes, "tien xu ly");
    expect(hits1).toHaveLength(1);
    expect(hits1[0].node.id).toBe("n1");

    const hits2 = searchAtlasNodes(nodes, "kien truc");
    expect(hits2).toHaveLength(1);
    expect(hits2[0].node.id).toBe("n2");

    const hits3 = searchAtlasNodes(nodes, "du lieu dau vao");
    expect(hits3).toHaveLength(1);
    expect(hits3[0].node.id).toBe("n1");
  });
});

describe("Stage 4 — export-import.ts (.mindatlas.json round-trip + Zod validation + Markdown)", () => {
  it("round-trips a .mindatlas.json backup preserving positions, pinnedPosition, viewport, and collapsedNodeIds, and remaps colliding documentId", () => {
    const demo = createInstantDemoBundle();
    const graphWithState: AtlasGraphRecord = {
      ...demo.graph,
      viewport: { x: 42.5, y: -18.25, zoom: 1.15 },
      collapsedNodeIds: ["sec_1"],
      nodes: demo.graph.nodes.map((node, idx) =>
        idx === 0
          ? {
              ...node,
              position: { x: 123, y: 456 },
              data: { ...node.data, pinnedPosition: true },
            }
          : node.id === "sec_1"
            ? { ...node, data: { ...node.data, collapsed: true } }
            : node,
      ),
    };

    const jsonString = serializeAtlasBackup({
      document: demo.document,
      units: demo.units,
      graph: graphWithState,
      exportedAt: "2026-12-21T08:00:00.000Z",
    });

    const parsedRaw = JSON.parse(jsonString) as Record<string, unknown>;
    expect(parsedRaw.schemaVersion).toBe(MINDATLAS_BACKUP_SCHEMA_VERSION);
    expect(parsedRaw.exportedAt).toBe("2026-12-21T08:00:00.000Z");

    // Importing against existing Instant Demo ID must remap to a new unique documentId
    const imported = parseAtlasBackupJson(jsonString, {
      existingDocumentIds: [INSTANT_DEMO_DOCUMENT_ID],
    });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.data.remappedDocumentId).toBe(true);
    expect(imported.data.document.id).not.toBe(INSTANT_DEMO_DOCUMENT_ID);
    expect(imported.data.graph.documentId).toBe(imported.data.document.id);
    expect(imported.data.graph.viewport).toEqual({ x: 42.5, y: -18.25, zoom: 1.15 });
    expect(imported.data.graph.collapsedNodeIds).toEqual(["sec_1"]);
    expect(imported.data.graph.nodes[0].position).toEqual({ x: 123, y: 456 });
    expect(imported.data.graph.nodes[0].data.pinnedPosition).toBe(true);
    expect(imported.data.graph.nodes[0].data.documentId).toBe(imported.data.document.id);
    for (const node of imported.data.graph.nodes) {
      for (const anchor of node.data.anchors) {
        expect(anchor.documentId).toBe(imported.data.document.id);
      }
    }
  });

  it("rejects malformed JSON, unsupported schemaVersion, and oversized backups cleanly", () => {
    const badJson = parseAtlasBackupJson("{ not valid json");
    expect(badJson.ok).toBe(false);

    const wrongVersion = parseAtlasBackupJson(
      JSON.stringify({ schemaVersion: 99, exportedAt: "2026-12-21T00:00:00.000Z" }),
    );
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) {
      expect(wrongVersion.error).toContain("schemaVersion");
    }

    const oversized = parseAtlasBackupJson("{}".repeat(200), { maxBytes: 100 });
    expect(oversized.ok).toBe(false);
  });

  it("exports clean hierarchical Markdown with YAML frontmatter, Vietnamese Unicode, blockquotes, and [p. XX] / [sl. XX] citations", () => {
    const demo = createInstantDemoBundle();
    const mdPptx = exportAtlasToMarkdown({
      document: demo.document,
      graph: demo.graph,
      exportedAt: "2026-12-21T08:00:00.000Z",
    });

    expect(mdPptx.startsWith("---\n")).toBe(true);
    expect(mdPptx).toContain('format: "pptx"');
    expect(mdPptx).toContain(`nodes: ${demo.graph.nodes.length}`);
    expect(mdPptx).toContain("exportedAt:");
    expect(mdPptx).toContain("# ");
    expect(mdPptx).toContain("## ");
    expect(mdPptx).toContain("### ");
    expect(mdPptx).toContain("[sl. 01]");
    expect(mdPptx).toContain("> ");
    // Verify Vietnamese Unicode characters are preserved intact
    expect(mdPptx).toContain("Kiến trúc");

    // Also verify PDF citation format `[p. XX]`
    const pdfDoc = { ...demo.document, format: "pdf" as const };
    const pdfGraph: AtlasGraphRecord = {
      ...demo.graph,
      nodes: demo.graph.nodes.map((node) => ({
        ...node,
        data: {
          ...node.data,
          anchors: node.data.anchors.map((a) => ({
            ...a,
            unitKind: "pdf-page" as const,
          })),
        },
      })),
    };
    const mdPdf = exportAtlasToMarkdown({
      document: pdfDoc,
      graph: pdfGraph,
      exportedAt: "2026-12-21T08:00:00.000Z",
    });
    expect(mdPdf).toContain('format: "pdf"');
    expect(mdPdf).toContain("[p. 1]");
  });
});

describe("Stage 4 — Security hardening on /api/analyze model override", () => {
  it("allows x-gemini-model override ONLY when request carries user BYOK key, ignoring header on server fallback", () => {
    expect(
      resolveAuthorizedGeminiModelId({
        isByok: true,
        headerModel: "gemini-2.5-pro",
        envModel: "gemini-3.5-flash-lite",
      }),
    ).toBe("gemini-2.5-pro");

    expect(
      resolveAuthorizedGeminiModelId({
        isByok: false,
        headerModel: "gemini-2.5-pro",
        envModel: "gemini-3.5-flash-lite",
      }),
    ).toBe("gemini-3.5-flash-lite");

    expect(
      resolveAuthorizedGeminiModelId({
        isByok: false,
        headerModel: "gemini-2.5-pro",
        envModel: undefined,
      }),
    ).toBe(DEFAULT_GEMINI_MODEL_ID);
  });

  it("still returns 401 MISSING_API_KEY when neither BYOK header nor server env key is provided", async () => {
    const prevEnv = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    try {
      const res = await analyzePost(
        new Request("http://localhost:3000/api/analyze", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-gemini-model": "gemini-2.5-pro",
          },
          body: JSON.stringify({}),
        }),
      );
      expect(res.status).toBe(401);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("MISSING_API_KEY");
    } finally {
      if (prevEnv !== undefined) {
        process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevEnv;
      }
    }
  });
});
