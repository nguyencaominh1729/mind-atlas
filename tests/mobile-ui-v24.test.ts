import { describe, expect, it } from "vitest";
import {
  buildMobileDrilldownView,
  buildMobileReviewQueue,
  filterMobileNodes,
  getAnchoredUnitIndices,
  getNodeNeighborSummary,
  type MobileExploreMode,
  type MobileReturnContext,
  type MobileSheetDetent,
  type MobileTab,
} from "@/lib/ui/mobile-navigation";
import type {
  AtlasEdgeRelation,
  AtlasFlowEdge,
  AtlasFlowNode,
  AtlasGraphRecord,
  AtlasNodeKind,
  NodeReviewStatus,
  SourceAnchor,
} from "@/types/atlas";

function makeAnchor(
  overrides: Partial<SourceAnchor> & { id: string; unitIndex: number },
): SourceAnchor {
  return {
    unitKind: "pdf-page",
    rects: [{ x: 0.1, y: 0.2, w: 0.7, h: 0.05 }],
    quote: "Trích dẫn nguyên văn từ tài liệu nguồn",
    confidence: 0.94,
    verificationTier: "exact",
    matchScore: 0.94,
    ...overrides,
  };
}

function makeNode(params: {
  id: string;
  kind?: AtlasNodeKind;
  title: string;
  summary?: string;
  depth?: number;
  documentId?: string;
  unitRange?: [number, number];
  reviewStatus?: NodeReviewStatus;
  anchors?: SourceAnchor[];
  tags?: string[];
  keyPoints?: string[];
  verbatimExcerpt?: string;
}): AtlasFlowNode {
  return {
    id: params.id,
    type: "atlas",
    position: { x: 0, y: 0 },
    data: {
      nodeId: params.id,
      documentId: params.documentId ?? "doc_main",
      kind: params.kind ?? "concept",
      title: params.title,
      summary: params.summary ?? "",
      keyPoints: params.keyPoints ?? [],
      verbatimExcerpt: params.verbatimExcerpt,
      depth: params.depth ?? 1,
      unitRange: params.unitRange ?? [1, 1],
      anchors: params.anchors ?? [],
      tags: params.tags ?? [],
      collapsed: false,
      descendantCount: 0,
      status: "ready",
      reviewStatus: params.reviewStatus,
    },
  };
}

function makeEdge(
  id: string,
  source: string,
  target: string,
  relation: AtlasEdgeRelation = "hierarchy",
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
    },
  };
}

function makeGraph(
  nodes: AtlasFlowNode[],
  edges: AtlasFlowEdge[],
  documentId = "doc_main",
): AtlasGraphRecord {
  return {
    documentId,
    version: 1,
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 0.8 },
    updatedAt: 1_760_000_000_000,
  };
}

describe("v2.4 — mobile-navigation: exported types & buildMobileDrilldownView", () => {
  it("builds exact breadcrumbs, direct children, and descendantCountById for nested hierarchies", () => {
    const tab: MobileTab = "explore";
    const exploreMode: MobileExploreMode = "cards";
    const detent: MobileSheetDetent = "peek";
    const returnCtx: MobileReturnContext = {
      fromTab: "explore",
      nodeId: "ev_1",
      nodeTitle: "Bằng chứng 1",
    };
    expect([tab, exploreMode, detent, returnCtx.nodeId]).toHaveLength(4);

    const graph = makeGraph(
      [
        makeNode({ id: "root", kind: "root", title: "Tài liệu gốc", depth: 0 }),
        makeNode({ id: "sec_1", kind: "section", title: "Chương 1", depth: 1 }),
        makeNode({ id: "sec_2", kind: "section", title: "Chương 2", depth: 1 }),
        makeNode({ id: "con_1", kind: "concept", title: "Kiến trúc lõi", depth: 2 }),
        makeNode({ id: "con_2", kind: "concept", title: "Tối ưu hóa", depth: 2 }),
        makeNode({ id: "ev_1", kind: "evidence", title: "Số liệu thực nghiệm", depth: 3 }),
      ],
      [
        makeEdge("e1", "root", "sec_1", "hierarchy"),
        makeEdge("e2", "root", "sec_2", "hierarchy"),
        makeEdge("e3", "sec_1", "con_1", "hierarchy"),
        makeEdge("e4", "sec_1", "con_2", "hierarchy"),
        makeEdge("e5", "con_1", "ev_1", "hierarchy"),
        // Lateral edge must not affect hierarchy drilldown children
        makeEdge("e_lat", "con_1", "sec_2", "supports", "Củng cố"),
      ],
    );

    const rootView = buildMobileDrilldownView(graph, "root");
    expect(rootView.focusNode?.id).toBe("root");
    expect(rootView.breadcrumbs.map((n) => n.id)).toEqual(["root"]);
    expect(rootView.children.map((n) => n.id)).toEqual(["sec_1", "sec_2"]);
    expect(rootView.orphanNodes).toEqual([]);
    expect(rootView.descendantCountById).toEqual({
      root: 5,
      sec_1: 3,
      sec_2: 0,
      con_1: 1,
      con_2: 0,
      ev_1: 0,
    });

    const deepView = buildMobileDrilldownView(graph, "ev_1");
    expect(deepView.focusNode?.id).toBe("ev_1");
    expect(deepView.breadcrumbs.map((n) => n.id)).toEqual([
      "root",
      "sec_1",
      "con_1",
      "ev_1",
    ]);
    expect(deepView.children).toEqual([]);
    expect(deepView.orphanNodes).toEqual([]);
  });

  it("prevents infinite loops on cyclic hierarchy graphs and excludes ancestor back-edges", () => {
    const graph = makeGraph(
      [
        makeNode({ id: "root", kind: "root", title: "Gốc", depth: 0 }),
        makeNode({ id: "a", kind: "section", title: "Nhánh A", depth: 1 }),
        makeNode({ id: "b", kind: "concept", title: "Nhánh B", depth: 2 }),
      ],
      [
        makeEdge("e1", "root", "a", "hierarchy"),
        makeEdge("e2", "a", "b", "hierarchy"),
        // Malformed back-edge + self-loop creating cycles
        makeEdge("e3", "b", "a", "hierarchy"),
        makeEdge("e4", "b", "root", "hierarchy"),
        makeEdge("e5", "a", "a", "hierarchy"),
      ],
    );

    const viewAtB = buildMobileDrilldownView(graph, "b");
    expect(viewAtB.focusNode?.id).toBe("b");
    expect(viewAtB.breadcrumbs.map((n) => n.id)).toEqual(["root", "a", "b"]);
    expect(viewAtB.children).toEqual([]);
    expect(viewAtB.descendantCountById.root).toBe(2);
    expect(viewAtB.descendantCountById.a).toBe(1);
    expect(viewAtB.descendantCountById.b).toBe(0);
  });

  it("falls back safely to root for invalid focusNodeId and surfaces orphanNodes at root level", () => {
    const graph = makeGraph(
      [
        makeNode({ id: "root", kind: "root", title: "Tài liệu chính", depth: 0 }),
        makeNode({ id: "sec_1", kind: "section", title: "Phần 1", depth: 1 }),
        makeNode({ id: "orphan_1", kind: "concept", title: "Ý tưởng độc lập", depth: 1 }),
        makeNode({ id: "orphan_2", kind: "question", title: "Câu hỏi rời", depth: 2 }),
      ],
      [
        makeEdge("e1", "root", "sec_1", "hierarchy"),
        // Lateral link does NOT make orphan_1 reachable via hierarchy
        makeEdge("e2", "sec_1", "orphan_1", "references"),
      ],
    );

    const fallbackView = buildMobileDrilldownView(graph, "non_existent_id");
    expect(fallbackView.focusNode?.id).toBe("root");
    expect(fallbackView.breadcrumbs.map((n) => n.id)).toEqual(["root"]);
    expect(fallbackView.children.map((n) => n.id)).toEqual(["sec_1"]);
    expect(fallbackView.orphanNodes.map((n) => n.id)).toEqual([
      "orphan_1",
      "orphan_2",
    ]);

    // When drilled into sec_1, orphanNodes are only shown at root level
    const secView = buildMobileDrilldownView(graph, "sec_1");
    expect(secView.orphanNodes).toEqual([]);

    // Empty / null graph is handled safely
    const emptyView = buildMobileDrilldownView(null, "root");
    expect(emptyView.focusNode).toBeNull();
    expect(emptyView.breadcrumbs).toEqual([]);
    expect(emptyView.children).toEqual([]);
    expect(emptyView.orphanNodes).toEqual([]);
  });
});

describe("v2.4 — mobile-navigation: filterMobileNodes", () => {
  const graph = makeGraph(
    [
      makeNode({
        id: "n1",
        title: "Đường ống Tổng hợp Dữ liệu",
        summary: "Tiền xử lý tài liệu tiếng Việt chuẩn NFD",
        tags: ["pipeline", "tieng-viet"],
        reviewStatus: "verified",
      }),
      makeNode({
        id: "n2",
        title: "Định vị Trích dẫn Nguồn",
        summary: "Khớp đoạn văn bản 0..1 chính xác",
        reviewStatus: "needs_edit",
      }),
      makeNode({
        id: "n3",
        title: "Cảnh báo Thiếu căn cứ",
        summary: "Đoạn tổng hợp chưa tìm thấy trang nguồn",
        reviewStatus: "unsupported",
      }),
      makeNode({
        id: "n4",
        title: "Bản sao Tiền xử lý",
        summary: "Nút trùng lặp cần kiểm tra",
        reviewStatus: "duplicate",
      }),
      makeNode({
        id: "n5",
        title: "Đánh giá Hiệu năng Bộ nhớ",
        summary: "Chưa kiểm duyệt bởi người dùng",
        reviewStatus: "unreviewed",
      }),
    ],
    [],
  );

  it("matches accented and unaccented Vietnamese NFD queries including đ/Đ -> d", () => {
    const res1 = filterMobileNodes(graph, { query: "duong ong tong hop" });
    expect(res1.map((n) => n.id)).toEqual(["n1"]);

    const res2 = filterMobileNodes(graph, { query: "ĐỊNH VỊ trích dẫn" });
    expect(res2.map((n) => n.id)).toEqual(["n2"]);

    const res3 = filterMobileNodes(graph, { query: "tien xu ly" });
    expect(res3.map((n) => n.id)).toEqual(["n4", "n1"]);
  });

  it("filters accurately by reviewStatus (all | unreviewed | attention | verified)", () => {
    expect(filterMobileNodes(graph, { reviewFilter: "all" })).toHaveLength(5);
    expect(
      filterMobileNodes(graph, { reviewFilter: "unreviewed" }).map((n) => n.id),
    ).toEqual(["n5"]);
    expect(
      filterMobileNodes(graph, { reviewFilter: "verified" }).map((n) => n.id),
    ).toEqual(["n1"]);
    expect(
      filterMobileNodes(graph, { reviewFilter: "attention" }).map((n) => n.id),
    ).toEqual(["n2", "n3", "n4"]);

    // Combined query + reviewFilter
    expect(
      filterMobileNodes(graph, {
        query: "tien xu ly",
        reviewFilter: "attention",
      }).map((n) => n.id),
    ).toEqual(["n4"]);
  });
});

describe("v2.4 — mobile-navigation: getNodeNeighborSummary", () => {
  it("separates parents, children, and lateralLinks with accurate isCrossSource flags", () => {
    const graph = makeGraph(
      [
        makeNode({
          id: "root",
          kind: "root",
          title: "Tổng hợp Cross-Atlas",
          documentId: "cross_ws",
        }),
        makeNode({
          id: "a1",
          kind: "concept",
          title: "Luận điểm Nguồn A",
          documentId: "cross_ws",
          anchors: [
            makeAnchor({
              id: "anc_a1",
              unitIndex: 2,
              documentId: "doc_a",
              documentTitle: "Báo cáo A.pdf",
            }),
          ],
        }),
        makeNode({
          id: "a2",
          kind: "evidence",
          title: "Dẫn chứng cùng Nguồn A",
          documentId: "cross_ws",
          anchors: [
            makeAnchor({
              id: "anc_a2",
              unitIndex: 3,
              documentId: "doc_a",
              documentTitle: "Báo cáo A.pdf",
            }),
          ],
        }),
        makeNode({
          id: "b1",
          kind: "concept",
          title: "Luận điểm đối lập Nguồn B",
          documentId: "cross_ws",
          anchors: [
            makeAnchor({
              id: "anc_b1",
              unitIndex: 5,
              documentId: "doc_b",
              documentTitle: "Nghiên cứu B.pdf",
            }),
          ],
        }),
        makeNode({
          id: "a1_child",
          kind: "evidence",
          title: "Ý con của A1",
          documentId: "cross_ws",
          anchors: [makeAnchor({ id: "anc_c1", unitIndex: 2, documentId: "doc_a" })],
        }),
      ],
      [
        makeEdge("e_p", "root", "a1", "hierarchy"),
        makeEdge("e_c", "a1", "a1_child", "hierarchy"),
        makeEdge("e_sup", "a1", "a2", "supports", "Củng cố"),
        makeEdge("e_con", "b1", "a1", "contrasts", "Mâu thuẫn"),
        makeEdge("e_ref", "a1", "b1", "references", "Liên quan"),
      ],
      "cross_ws",
    );

    const summary = getNodeNeighborSummary(graph, "a1");
    expect(summary.parents.map((n) => n.id)).toEqual(["root"]);
    expect(summary.children.map((n) => n.id)).toEqual(["a1_child"]);
    expect(summary.lateralLinks).toHaveLength(3);

    const sameSourceLink = summary.lateralLinks.find(
      (link) => link.edge.id === "e_sup",
    );
    expect(sameSourceLink?.relation).toBe("supports");
    expect(sameSourceLink?.direction).toBe("outgoing");
    expect(sameSourceLink?.otherNode.id).toBe("a2");
    expect(sameSourceLink?.isCrossSource).toBe(false);

    const crossContrastLink = summary.lateralLinks.find(
      (link) => link.edge.id === "e_con",
    );
    expect(crossContrastLink?.relation).toBe("contrasts");
    expect(crossContrastLink?.direction).toBe("incoming");
    expect(crossContrastLink?.otherNode.id).toBe("b1");
    expect(crossContrastLink?.isCrossSource).toBe(true);

    const crossRefLink = summary.lateralLinks.find(
      (link) => link.edge.id === "e_ref",
    );
    expect(crossRefLink?.relation).toBe("references");
    expect(crossRefLink?.isCrossSource).toBe(true);
  });
});

describe("v2.4 — mobile-navigation: buildMobileReviewQueue & getAnchoredUnitIndices", () => {
  it("orders review queue by priority: unreviewed -> attention -> verified", () => {
    const graph = makeGraph(
      [
        makeNode({ id: "v1", title: "Đã duyệt 1", reviewStatus: "verified" }),
        makeNode({ id: "e1", title: "Cần sửa 1", reviewStatus: "needs_edit" }),
        makeNode({ id: "u1", title: "Chưa duyệt 1" }),
        makeNode({ id: "s1", title: "Thiếu căn cứ", reviewStatus: "unsupported" }),
        makeNode({ id: "d1", title: "Trùng lặp", reviewStatus: "duplicate" }),
        makeNode({ id: "u2", title: "Chưa duyệt 2", reviewStatus: "unreviewed" }),
        makeNode({ id: "v2", title: "Đã duyệt 2", reviewStatus: "verified" }),
      ],
      [],
    );

    const allQueue = buildMobileReviewQueue(graph, "all");
    expect(allQueue.map((n) => n.id)).toEqual([
      "u1",
      "u2",
      "e1",
      "s1",
      "d1",
      "v1",
      "v2",
    ]);

    expect(
      buildMobileReviewQueue(graph, "unreviewed").map((n) => n.id),
    ).toEqual(["u1", "u2"]);
    expect(
      buildMobileReviewQueue(graph, "attention").map((n) => n.id),
    ).toEqual(["e1", "s1", "d1"]);
    expect(
      buildMobileReviewQueue(graph, "verified").map((n) => n.id),
    ).toEqual(["v1", "v2"]);
  });

  it("returns sorted deduplicated 0-based unitIndex array scoped to activeDocId", () => {
    const graph = makeGraph(
      [
        makeNode({
          id: "n1",
          title: "Nút 1",
          documentId: "cross_ws",
          anchors: [
            makeAnchor({ id: "a1", unitIndex: 4, documentId: "doc_a" }),
            makeAnchor({ id: "a2", unitIndex: 1, documentId: "doc_a" }),
          ],
        }),
        makeNode({
          id: "n2",
          title: "Nút 2",
          documentId: "cross_ws",
          anchors: [
            // Duplicate page 4 on doc_a + page 2 on doc_b
            makeAnchor({ id: "a3", unitIndex: 4, documentId: "doc_a" }),
            makeAnchor({ id: "a4", unitIndex: 2, documentId: "doc_b" }),
            makeAnchor({ id: "a5", unitIndex: 7, documentId: "doc_a" }),
          ],
        }),
      ],
      [],
      "cross_ws",
    );

    // 1-based pages [1, 4, 7] -> 0-based [0, 3, 6]
    expect(getAnchoredUnitIndices(graph, "doc_a")).toEqual([0, 3, 6]);
    // 1-based page [2] -> 0-based [1]
    expect(getAnchoredUnitIndices(graph, "doc_b")).toEqual([1]);
    expect(getAnchoredUnitIndices(graph, "doc_missing")).toEqual([]);
    expect(getAnchoredUnitIndices(null, "doc_a")).toEqual([]);

    // Single-document legacy anchors without anchor.documentId match graph.documentId
    const singleGraph = makeGraph(
      [
        makeNode({
          id: "s1",
          title: "Single 1",
          documentId: "doc_single",
          anchors: [
            makeAnchor({ id: "sa1", unitIndex: 5 }),
            makeAnchor({ id: "sa2", unitIndex: 2 }),
            makeAnchor({ id: "sa3", unitIndex: 5 }),
          ],
        }),
      ],
      [],
      "doc_single",
    );
    expect(getAnchoredUnitIndices(singleGraph, "doc_single")).toEqual([1, 4]);
  });
});
