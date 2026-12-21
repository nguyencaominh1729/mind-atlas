import { describe, expect, it } from "vitest";
import { createInstantDemoBundle } from "@/lib/demo/instant-demo";
import {
  applySnapshotToGraph,
  canRedoHistory,
  canUndoHistory,
  cloneGraphSnapshot,
  createGraphHistory,
  MAX_GRAPH_HISTORY,
  pushGraphHistory,
  redoGraphHistory,
  undoGraphHistory,
} from "@/lib/graph/history";
import {
  addAtlasNode,
  bootstrapEmptyGraph,
  connectAtlasNodes,
  createNodeFromSourceSelection,
  deleteAtlasEdge,
  deleteAtlasNode,
  MIN_SOURCE_SELECTION_LENGTH,
  updateAtlasEdgeRelation,
  updateAtlasNode,
} from "@/lib/graph/mutations";
import {
  atlasGraphRecordSchema,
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
      documentId: "doc_v12",
      kind: "concept",
      title: `Node ${id}`,
      summary: `Summary ${id}`,
      keyPoints: ["Key point A"],
      depth: 1,
      unitRange: [1, 1],
      anchors: [],
      tags: ["core"],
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

function makeSampleGraph(): AtlasGraphRecord {
  return {
    documentId: "doc_v12",
    version: 1,
    nodes: [
      makeNode("root", {
        position: { x: 0, y: 0 },
        data: { kind: "root", title: "Root Thesis", depth: 0, descendantCount: 2 },
      }),
      makeNode("sec_1", {
        position: { x: 360, y: 0 },
        data: { kind: "section", title: "Section 1", depth: 1, descendantCount: 1 },
      }),
      makeNode("ev_1", {
        position: { x: 720, y: 0 },
        data: { kind: "evidence", title: "Evidence 1", depth: 2, descendantCount: 0 },
      }),
    ],
    edges: [
      makeEdge("e_root_sec1", "root", "sec_1", "hierarchy"),
      makeEdge("e_sec1_ev1", "sec_1", "ev_1", "hierarchy"),
      makeEdge("e_ev1_root", "ev_1", "root", "supports", "Supports"),
    ],
    viewport: { x: 20, y: 30, zoom: 0.82 },
    collapsedNodeIds: [],
    updatedAt: 1700000000000,
  };
}

describe("v1.2 — Undo / Redo History Stack (src/lib/graph/history.ts)", () => {
  it("caps past history at MAX_GRAPH_HISTORY (50) by dropping oldest snapshots", () => {
    expect(MAX_GRAPH_HISTORY).toBe(50);

    let history = createGraphHistory();
    expect(canUndoHistory(history)).toBe(false);
    expect(canRedoHistory(history)).toBe(false);

    const baseGraph = makeSampleGraph();
    for (let i = 1; i <= 65; i++) {
      const snap = cloneGraphSnapshot({
        ...baseGraph,
        nodes: baseGraph.nodes.map((n) =>
          n.id === "sec_1"
            ? { ...n, data: { ...n.data, title: `Step ${i}` } }
            : n,
        ),
      });
      history = pushGraphHistory(history, snap);
    }

    expect(history.past).toHaveLength(50);
    expect(history.future).toHaveLength(0);
    // Oldest retained entry should be Step 16 (65 - 50 + 1)
    expect(history.past[0].nodes.find((n) => n.id === "sec_1")?.data.title).toBe(
      "Step 16",
    );
    expect(
      history.past[history.past.length - 1].nodes.find((n) => n.id === "sec_1")
        ?.data.title,
    ).toBe("Step 65");
  });

  it("supports undo and redo while preserving immutable snapshots and clearing future on a new edit branch", () => {
    const g0 = makeSampleGraph();
    const s0 = cloneGraphSnapshot(g0);
    let history = createGraphHistory();

    // Edit 1: rename sec_1 -> V1
    const edit1 = updateAtlasNode(g0, "sec_1", { title: "Section V1" });
    expect(edit1.ok).toBe(true);
    if (!edit1.ok) return;
    history = pushGraphHistory(history, s0);

    // Edit 2: rename sec_1 -> V2
    const s1 = cloneGraphSnapshot(edit1.graph);
    const edit2 = updateAtlasNode(edit1.graph, "sec_1", { title: "Section V2" });
    expect(edit2.ok).toBe(true);
    if (!edit2.ok) return;
    history = pushGraphHistory(history, s1);

    expect(canUndoHistory(history)).toBe(true);
    expect(canRedoHistory(history)).toBe(false);

    // Undo once -> restores V1
    const undo1 = undoGraphHistory(history, cloneGraphSnapshot(edit2.graph));
    expect(undo1).not.toBeNull();
    if (!undo1) return;
    history = undo1.history;
    const restored1 = applySnapshotToGraph(edit2.graph, undo1.snapshot, 1700000001000);
    expect(restored1.nodes.find((n) => n.id === "sec_1")?.data.title).toBe(
      "Section V1",
    );
    // Viewport stays intact on undo
    expect(restored1.viewport).toEqual(edit2.graph.viewport);
    expect(canRedoHistory(history)).toBe(true);

    // Redo -> restores V2
    const redo1 = redoGraphHistory(history, cloneGraphSnapshot(restored1));
    expect(redo1).not.toBeNull();
    if (!redo1) return;
    history = redo1.history;
    const restored2 = applySnapshotToGraph(restored1, redo1.snapshot, 1700000002000);
    expect(restored2.nodes.find((n) => n.id === "sec_1")?.data.title).toBe(
      "Section V2",
    );
    expect(canRedoHistory(history)).toBe(false);

    // Undo back to V1, then branch with Edit 3 -> future stack MUST be cleared
    const undoAgain = undoGraphHistory(history, cloneGraphSnapshot(restored2));
    expect(undoAgain).not.toBeNull();
    if (!undoAgain) return;
    expect(undoAgain.history.future).toHaveLength(1);

    const branchedHistory = pushGraphHistory(
      undoAgain.history,
      undoAgain.snapshot,
    );
    expect(branchedHistory.future).toHaveLength(0);
    expect(canRedoHistory(branchedHistory)).toBe(false);
  });

  it("returns null when undoing empty past or redoing empty future", () => {
    const history = createGraphHistory();
    const snap = cloneGraphSnapshot(makeSampleGraph());
    expect(undoGraphHistory(history, snap)).toBeNull();
    expect(redoGraphHistory(history, snap)).toBeNull();
  });
});

describe("v1.2 — Direct Graph Mutations (src/lib/graph/mutations.ts)", () => {
  it("edits node title, summary, kind, keyPoints, and tags immutably while keeping Dexie Zod schema valid", () => {
    const base = makeSampleGraph();
    const result = updateAtlasNode(
      base,
      "sec_1",
      {
        title: "  Chương 1: Tổng quan  ",
        summary: "  Tóm tắt mới chuẩn xác hơn.  ",
        kind: "question",
        keyPoints: ["  Luận điểm A  ", "", "Luận điểm B"],
        tags: ["#kiến-trúc", "core", "CORE", "  "],
      },
      1700000010000,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Input graph is untouched (immutable)
    expect(base.nodes.find((n) => n.id === "sec_1")?.data.title).toBe("Section 1");

    const updated = result.node;
    expect(updated.data.title).toBe("Chương 1: Tổng quan");
    expect(updated.data.summary).toBe("Tóm tắt mới chuẩn xác hơn.");
    expect(updated.data.kind).toBe("question");
    expect(updated.data.keyPoints).toEqual(["Luận điểm A", "Luận điểm B"]);
    expect(updated.data.tags).toEqual(["kiến-trúc", "core"]);
    expect(() => atlasGraphRecordSchema.parse(result.graph)).not.toThrow();
  });

  it("rejects blank titles and prevents demoting the sole root node", () => {
    const base = makeSampleGraph();

    const blankTitle = updateAtlasNode(base, "sec_1", { title: "   " });
    expect(blankTitle.ok).toBe(false);

    const demoteRoot = updateAtlasNode(base, "root", {
      title: "Root Renamed",
      kind: "concept",
    });
    expect(demoteRoot.ok).toBe(false);

    // Editing root's title/summary without changing kind is allowed
    const editRootText = updateAtlasNode(base, "root", {
      title: "Root Renamed Safely",
      summary: "Updated root synthesis",
    });
    expect(editRootText.ok).toBe(true);
    if (editRootText.ok) {
      expect(editRootText.node.data.kind).toBe("root");
      expect(editRootText.node.data.title).toBe("Root Renamed Safely");
    }
  });

  it("adds a manual child node with pinnedPosition=true, hierarchy edge, and updated descendantCount", () => {
    const base: AtlasGraphRecord = {
      ...makeSampleGraph(),
      collapsedNodeIds: ["sec_1"],
    };

    const result = addAtlasNode(
      base,
      {
        id: "manual_1",
        parentId: "sec_1",
        kind: "concept",
        title: "Ý tưởng thủ công",
        summary: "Ghi chú thêm của người đọc",
        keyPoints: ["Điểm 1"],
        tags: ["manual"],
      },
      1700000020000,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.node.id).toBe("manual_1");
    expect(result.node.data.pinnedPosition).toBe(true);
    expect(result.node.data.depth).toBe(2);
    expect(result.edge?.source).toBe("sec_1");
    expect(result.edge?.target).toBe("manual_1");
    expect(result.edge?.data?.relation).toBe("hierarchy");

    // Collapsed parent is auto-expanded so newly created child is visible immediately
    expect(result.graph.collapsedNodeIds).not.toContain("sec_1");

    // Descendant counts refreshed: root -> 3 (sec_1, ev_1, manual_1), sec_1 -> 2
    expect(result.graph.nodes.find((n) => n.id === "sec_1")?.data.descendantCount).toBe(2);
    expect(result.graph.nodes.find((n) => n.id === "root")?.data.descendantCount).toBe(3);
    expect(() => atlasGraphRecordSchema.parse(result.graph)).not.toThrow();
  });

  it("protects the sole root node from deletion while deleting non-root nodes and cleaning orphan edges", () => {
    const base = makeSampleGraph();

    const delRoot = deleteAtlasNode(base, "root");
    expect(delRoot.ok).toBe(false);
    if (!delRoot.ok) {
      expect(delRoot.reason).toBe("ROOT_PROTECTED");
    }

    const delSec = deleteAtlasNode(base, "sec_1", 1700000030000);
    expect(delSec.ok).toBe(true);
    if (!delSec.ok) return;

    expect(delSec.graph.nodes.map((n) => n.id)).toEqual(["root", "ev_1"]);
    // Both edges touching sec_1 (e_root_sec1, e_sec1_ev1) must be removed; e_ev1_root stays
    expect(delSec.removedEdgeIds.sort()).toEqual(["e_root_sec1", "e_sec1_ev1"]);
    expect(delSec.graph.edges.map((e) => e.id)).toEqual(["e_ev1_root"]);
    expect(delSec.graph.nodes.find((n) => n.id === "root")?.data.descendantCount).toBe(0);
    expect(() => atlasGraphRecordSchema.parse(delSec.graph)).not.toThrow();
  });

  it("connects nodes with default 'references' relation, rejects self-loops/duplicates, changes relation, and deletes edges", () => {
    const base = makeSampleGraph();

    // Self-loop rejected
    const selfLoop = connectAtlasNodes(base, { source: "sec_1", target: "sec_1" });
    expect(selfLoop.ok).toBe(false);

    // Duplicate (root -> sec_1 already exists) rejected
    const duplicate = connectAtlasNodes(base, { source: "root", target: "sec_1" });
    expect(duplicate.ok).toBe(false);

    // Valid new connection defaults to 'references'
    const connected = connectAtlasNodes(
      base,
      { id: "e_manual_ref", source: "root", target: "ev_1" },
      1700000040000,
    );
    expect(connected.ok).toBe(true);
    if (!connected.ok) return;

    expect(connected.edge.data?.relation).toBe("references");
    expect(connected.graph.edges.some((e) => e.id === "e_manual_ref")).toBe(true);

    // Switch relation from references -> contrasts -> supports -> hierarchy
    const switched = updateAtlasEdgeRelation(
      connected.graph,
      "e_manual_ref",
      "contrasts",
      1700000045000,
    );
    expect(switched.ok).toBe(true);
    if (!switched.ok) return;
    expect(
      switched.graph.edges.find((e) => e.id === "e_manual_ref")?.data?.relation,
    ).toBe("contrasts");

    // Delete the edge cleanly
    const deleted = deleteAtlasEdge(switched.graph, "e_manual_ref", 1700000050000);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.graph.edges.some((e) => e.id === "e_manual_ref")).toBe(false);
    expect(() => atlasGraphRecordSchema.parse(deleted.graph)).not.toThrow();
  });

  it("creates an evidence node with grounded 0..1 SourceAnchor from highlighted source slide text (>= 8 chars)", () => {
    expect(MIN_SOURCE_SELECTION_LENGTH).toBe(8);

    const demo = createInstantDemoBundle();
    const slide2 = demo.units.find((u) => u.unitIndex === 2)!;
    const excerpt =
      "Cơ sở dữ liệu IndexedDB thông qua Dexie lưu trữ tệp gốc, danh sách trang đã phân tích";

    // Too short selection is rejected
    const tooShort = createNodeFromSourceSelection({
      graph: demo.graph,
      documentId: demo.document.id,
      unit: slide2,
      unitKind: "pptx-slide",
      selectedText: "Dexie",
    });
    expect(tooShort.ok).toBe(false);

    // Valid highlight creates evidence node with verified 0..1 anchor and attaches to selected parent (or root)
    const created = createNodeFromSourceSelection({
      graph: demo.graph,
      documentId: demo.document.id,
      unit: slide2,
      unitKind: "pptx-slide",
      selectedText: excerpt,
      parentId: demo.graph.nodes[1]?.id,
      now: 1700000060000,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.node.data.kind).toBe("evidence");
    expect(created.node.data.verbatimExcerpt).toBe(excerpt);
    expect(created.node.data.pinnedPosition).toBe(true);
    expect(created.node.data.unitRange).toEqual([2, 2]);
    expect(created.anchor).not.toBeNull();
    expect(created.node.data.anchors).toHaveLength(1);
    expect(created.node.data.anchors[0].unitIndex).toBe(2);
    expect(created.node.data.anchors[0].rects.length).toBeGreaterThan(0);
    expect(created.node.data.anchors[0].confidence).toBeGreaterThanOrEqual(0.95);
    expect(created.edge?.source).toBe(demo.graph.nodes[1]?.id);
    expect(created.edge?.target).toBe(created.node.id);
    expect(created.edge?.data?.relation).toBe("hierarchy");
    expect(() => atlasGraphRecordSchema.parse(created.graph)).not.toThrow();
  });

  it("restores deleted node, incident edges, and descendant counts on Undo and removes them again on Redo", () => {
    const base = makeSampleGraph();
    let history = createGraphHistory();

    const deleted = deleteAtlasNode(base, "sec_1", 1700000070000);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;

    history = pushGraphHistory(history, cloneGraphSnapshot(base));
    expect(deleted.graph.nodes).toHaveLength(2);
    expect(deleted.graph.edges).toHaveLength(1);

    const undone = undoGraphHistory(history, cloneGraphSnapshot(deleted.graph));
    expect(undone).not.toBeNull();
    if (!undone) return;

    const restored = applySnapshotToGraph(deleted.graph, undone.snapshot);
    expect(restored.nodes.map((n) => n.id)).toEqual(["root", "sec_1", "ev_1"]);
    expect(restored.edges.map((e) => e.id).sort()).toEqual([
      "e_ev1_root",
      "e_root_sec1",
      "e_sec1_ev1",
    ]);
    expect(restored.nodes.find((n) => n.id === "root")?.data.descendantCount).toBe(2);

    const redone = redoGraphHistory(undone.history, cloneGraphSnapshot(restored));
    expect(redone).not.toBeNull();
    if (!redone) return;
    const reapplied = applySnapshotToGraph(restored, redone.snapshot);
    expect(reapplied.nodes.map((n) => n.id)).toEqual(["root", "ev_1"]);
    expect(reapplied.edges.map((e) => e.id)).toEqual(["e_ev1_root"]);
  });

  it("bootstraps an empty graph and uses normalized fallback rects when direct quote alignment misses", () => {
    const empty = bootstrapEmptyGraph({
      id: "doc_pdf_manual",
      title: "Manual Study Paper",
      unitCount: 12,
    });
    expect(empty.nodes).toHaveLength(1);
    expect(empty.nodes[0].data.kind).toBe("root");

    const created = createNodeFromSourceSelection({
      graph: empty,
      documentId: "doc_pdf_manual",
      unit: {
        unitIndex: 4,
        aspectRatio: 0.77,
        heading: "Results",
        plainText: "Completely unrelated span content",
        spans: [
          {
            text: "Completely unrelated span content",
            start: 0,
            end: 33,
            rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.04 },
          },
        ],
      },
      unitKind: "pdf-page",
      selectedText: "Custom highlighted note from speaker or OCR layer",
      fallbackRects: [{ x: 0.12, y: 0.34, w: 0.65, h: 0.05 }],
      now: 1700000080000,
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.anchor).not.toBeNull();
    expect(created.anchor?.unitKind).toBe("pdf-page");
    expect(created.anchor?.unitIndex).toBe(4);
    expect(created.anchor?.rects[0]).toEqual({ x: 0.12, y: 0.34, w: 0.65, h: 0.05 });
    expect(() => atlasGraphRecordSchema.parse(created.graph)).not.toThrow();
  });
});
