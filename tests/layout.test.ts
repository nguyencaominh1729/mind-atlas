import { describe, expect, it, vi } from "vitest";
import { createInstantDemoBundle } from "@/lib/demo/instant-demo";
import {
  computeAtlasLayout,
  createDebouncedLayoutScheduler,
  estimateNodeDimensions,
} from "@/lib/layout/elk-layout";
import {
  resolveZoomTier,
  ZOOM_THRESHOLDS,
  type ZoomTier,
} from "@/lib/layout/semantic-zoom";
import type { AtlasFlowEdge, AtlasFlowNode, AtlasNodeKind } from "@/types/atlas";

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  tolerance = 0.5,
): boolean {
  return (
    a.x < b.x + b.width - tolerance &&
    a.x + a.width > b.x + tolerance &&
    a.y < b.y + b.height - tolerance &&
    a.y + a.height > b.y + tolerance
  );
}

function assertFiniteAndNonOverlapping(nodes: readonly AtlasFlowNode[]): void {
  const boxes = nodes.map((node) => {
    expect(Number.isFinite(node.position.x)).toBe(true);
    expect(Number.isFinite(node.position.y)).toBe(true);
    expect(Number.isNaN(node.position.x)).toBe(false);
    expect(Number.isNaN(node.position.y)).toBe(false);

    const dims = estimateNodeDimensions(node);
    expect(dims.width).toBeGreaterThan(0);
    expect(dims.height).toBeGreaterThan(0);

    return {
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: dims.width,
      height: dims.height,
    };
  });

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlaps = rectsOverlap(a, b);
      if (overlaps) {
        throw new Error(
          `Expected zero node overlap, but "${a.id}" (${a.x},${a.y},${a.width}x${a.height}) overlaps "${b.id}" (${b.x},${b.y},${b.width}x${b.height})`,
        );
      }
    }
  }
}

function createSyntheticStressGraph(nodeCount: number): {
  nodes: AtlasFlowNode[];
  edges: AtlasFlowEdge[];
} {
  const nodes: AtlasFlowNode[] = [];
  const edges: AtlasFlowEdge[] = [];
  const documentId = "doc_stress_100";

  const makeNode = (
    id: string,
    kind: AtlasNodeKind,
    depth: number,
    index: number,
  ): AtlasFlowNode => ({
    id,
    type: "atlas",
    position: { x: 0, y: 0 },
    data: {
      nodeId: id,
      documentId,
      kind,
      title: `Node ${index}: Kiến trúc tri thức phân tầng ${kind.toUpperCase()}`,
      summary:
        "Tóm tắt cô đọng mô tả lập luận cốt lõi và liên kết trực tiếp với tài liệu nguồn chuẩn hóa 0..1.",
      keyPoints: [
        "Ý chính thứ nhất với dữ kiện thực nghiệm",
        "Ý chính thứ hai mô tả tương quan giữa các chương",
      ],
      verbatimExcerpt:
        kind === "evidence"
          ? "Trích dẫn nguyên văn được kiểm chứng trên trang nguồn bằng thuật toán căn chỉnh cục bộ."
          : undefined,
      depth,
      unitRange: [Math.max(1, (index % 20) + 1), Math.max(1, (index % 20) + 2)],
      anchors: [],
      tags: [kind, `cluster-${index % 5}`],
      collapsed: false,
      descendantCount: kind === "root" ? nodeCount - 1 : kind === "section" ? 12 : 0,
      status: "ready",
    },
  });

  nodes.push(makeNode("root_0", "root", 0, 0));

  const sectionCount = 8;
  for (let s = 1; s <= sectionCount && nodes.length < nodeCount; s++) {
    const secId = `sec_${s}`;
    nodes.push(makeNode(secId, "section", 1, nodes.length));
    edges.push({
      id: `e_root_${secId}`,
      type: "semantic",
      source: "root_0",
      target: secId,
      data: { relation: "hierarchy", confidence: 1 },
    });
  }

  let cursor = 1;
  while (nodes.length < nodeCount) {
    const sectionIdx = ((cursor - 1) % sectionCount) + 1;
    const conceptId = `con_${cursor}`;
    nodes.push(makeNode(conceptId, "concept", 2, nodes.length));
    edges.push({
      id: `e_sec_${sectionIdx}_${conceptId}`,
      type: "semantic",
      source: `sec_${sectionIdx}`,
      target: conceptId,
      data: { relation: "hierarchy", confidence: 1 },
    });

    if (nodes.length < nodeCount) {
      const evId = `ev_${cursor}`;
      nodes.push(makeNode(evId, "evidence", 3, nodes.length));
      edges.push({
        id: `e_${conceptId}_${evId}`,
        type: "semantic",
        source: conceptId,
        target: evId,
        data: { relation: "hierarchy", confidence: 1 },
      });
      edges.push({
        id: `e_sup_${conceptId}_${evId}`,
        type: "semantic",
        source: conceptId,
        target: evId,
        data: { relation: "supports", label: "chứng minh", confidence: 0.92 },
      });
    }

    if (cursor > 1 && cursor % 4 === 0 && nodes.length < nodeCount) {
      const qId = `q_${cursor}`;
      nodes.push(makeNode(qId, "question", 3, nodes.length));
      edges.push({
        id: `e_${conceptId}_${qId}`,
        type: "semantic",
        source: conceptId,
        target: qId,
        data: { relation: "contrasts", label: "phản biện", confidence: 0.85 },
      });
    }

    if (cursor > 2 && cursor % 5 === 0) {
      edges.push({
        id: `e_ref_${conceptId}_con_${cursor - 2}`,
        type: "semantic",
        source: conceptId,
        target: `con_${cursor - 2}`,
        data: { relation: "references", label: "tham chiếu chéo", confidence: 0.8 },
      });
    }

    cursor++;
  }

  return { nodes, edges };
}

describe("Stage 3 — Semantic Zoom 3-tier hysteresis (resolveZoomTier)", () => {
  it("resolves initial zoom tier cleanly without previous tier using locked thresholds (0.50 / 1.05)", () => {
    expect(ZOOM_THRESHOLDS.macroMax).toBe(0.5);
    expect(ZOOM_THRESHOLDS.microMin).toBe(1.05);

    expect(resolveZoomTier(0.47)).toBe("macro");
    expect(resolveZoomTier(0.49)).toBe("macro");
    expect(resolveZoomTier(0.5)).toBe("meso");
    expect(resolveZoomTier(0.51)).toBe("meso");
    expect(resolveZoomTier(0.53)).toBe("meso");
    expect(resolveZoomTier(1.01)).toBe("meso");
    expect(resolveZoomTier(1.04)).toBe("meso");
    expect(resolveZoomTier(1.05)).toBe("micro");
    expect(resolveZoomTier(1.06)).toBe("micro");
    expect(resolveZoomTier(1.09)).toBe("micro");
  });

  it("prevents tier flicker inside the lower hysteresis deadband [0.48, 0.52)", () => {
    // Starting from macro, zooming up through 0.49 and 0.51 stays macro until >= 0.52
    expect(resolveZoomTier(0.47, "macro")).toBe("macro");
    expect(resolveZoomTier(0.49, "macro")).toBe("macro");
    expect(resolveZoomTier(0.51, "macro")).toBe("macro");
    expect(resolveZoomTier(0.52, "macro")).toBe("meso");
    expect(resolveZoomTier(0.53, "macro")).toBe("meso");

    // Starting from meso, zooming down through 0.51 and 0.49 stays meso until < 0.48
    expect(resolveZoomTier(0.53, "meso")).toBe("meso");
    expect(resolveZoomTier(0.51, "meso")).toBe("meso");
    expect(resolveZoomTier(0.49, "meso")).toBe("meso");
    expect(resolveZoomTier(0.48, "meso")).toBe("meso");
    expect(resolveZoomTier(0.47, "meso")).toBe("macro");
  });

  it("prevents tier flicker inside the upper hysteresis deadband [1.02, 1.08)", () => {
    // Starting from meso, zooming up through 1.04 and 1.06 stays meso until >= 1.08
    expect(resolveZoomTier(1.01, "meso")).toBe("meso");
    expect(resolveZoomTier(1.04, "meso")).toBe("meso");
    expect(resolveZoomTier(1.06, "meso")).toBe("meso");
    expect(resolveZoomTier(1.08, "meso")).toBe("micro");
    expect(resolveZoomTier(1.09, "meso")).toBe("micro");

    // Starting from micro, zooming down through 1.06 and 1.04 stays micro until < 1.02
    expect(resolveZoomTier(1.09, "micro")).toBe("micro");
    expect(resolveZoomTier(1.06, "micro")).toBe("micro");
    expect(resolveZoomTier(1.04, "micro")).toBe("micro");
    expect(resolveZoomTier(1.02, "micro")).toBe("micro");
    expect(resolveZoomTier(1.01, "micro")).toBe("meso");
  });

  it("handles large direct jumps across two tiers and invalid zoom values safely", () => {
    expect(resolveZoomTier(1.09, "macro")).toBe("micro");
    expect(resolveZoomTier(0.47, "micro")).toBe("macro");
    expect(resolveZoomTier(Number.NaN, "macro")).toBe("macro");
    expect(resolveZoomTier(Number.POSITIVE_INFINITY, "micro")).toBe("micro");
    expect(resolveZoomTier(Number.NaN)).toBe("meso");

    // Simulate oscillatory wheel jitter right across 0.50 and 1.05
    let tier: ZoomTier = "meso";
    for (const z of [0.51, 0.49, 0.51, 0.49, 1.04, 1.06, 1.04, 1.06]) {
      tier = resolveZoomTier(z, tier);
      expect(tier).toBe("meso");
    }
  });
});

describe("Stage 3 — ELK Layered Auto-Layout (computeAtlasLayout)", () => {
  it("lays out the 13-node Instant Demo graph with finite coordinates and zero overlap", async () => {
    const demo = createInstantDemoBundle();
    expect(demo.graph.nodes).toHaveLength(13);

    const result = await computeAtlasLayout(demo.graph.nodes, demo.graph.edges);
    expect(result.nodes).toHaveLength(13);
    expect(Number.isFinite(result.width)).toBe(true);
    expect(Number.isFinite(result.height)).toBe(true);

    assertFiniteAndNonOverlapping(result.nodes);

    // Root node should sit at the left-most layer (x <= every section node)
    const root = result.nodes.find((n) => n.data.kind === "root");
    const sections = result.nodes.filter((n) => n.data.kind === "section");
    expect(root).toBeDefined();
    expect(sections.length).toBeGreaterThan(0);
    for (const section of sections) {
      expect(section.position.x).toBeGreaterThan(root!.position.x);
    }
  });

  it("preserves exact coordinates of pinnedPosition nodes and prevents unpinned overlap", async () => {
    const demo = createInstantDemoBundle();
    const initial = await computeAtlasLayout(demo.graph.nodes, demo.graph.edges);

    // Pin two nodes: one far away and one right on top of another node's default slot
    const targetA = initial.nodes[1];
    const targetB = initial.nodes[4];
    const pinnedPosA = { x: 412, y: 128 };
    const pinnedPosB = {
      x: initial.nodes[5].position.x,
      y: initial.nodes[5].position.y,
    };

    const withPins: AtlasFlowNode[] = initial.nodes.map((node) => {
      if (node.id === targetA.id) {
        return {
          ...node,
          position: { ...pinnedPosA },
          data: { ...node.data, pinnedPosition: true },
        };
      }
      if (node.id === targetB.id) {
        return {
          ...node,
          position: { ...pinnedPosB },
          data: { ...node.data, pinnedPosition: true },
        };
      }
      return node;
    });

    const partialResult = await computeAtlasLayout(withPins, demo.graph.edges);
    const outA = partialResult.nodes.find((n) => n.id === targetA.id);
    const outB = partialResult.nodes.find((n) => n.id === targetB.id);

    expect(outA?.position).toEqual(pinnedPosA);
    expect(outA?.data.pinnedPosition).toBe(true);
    expect(outB?.position).toEqual(pinnedPosB);
    expect(outB?.data.pinnedPosition).toBe(true);

    // Every unpinned node must still have finite, zero-overlap coordinates
    assertFiniteAndNonOverlapping(partialResult.nodes);

    // Resetting pinned nodes ("Re-layout All") clears pinnedPosition and reflows cleanly
    const resetResult = await computeAtlasLayout(withPins, demo.graph.edges, {
      resetPinned: true,
    });
    for (const node of resetResult.nodes) {
      expect(node.data.pinnedPosition).toBeFalsy();
    }
    assertFiniteAndNonOverlapping(resetResult.nodes);
  });

  it("scales cleanly to a 108-node stress graph with zero NaN, zero overlap, and fast runtime", async () => {
    const { nodes, edges } = createSyntheticStressGraph(108);
    expect(nodes.length).toBeGreaterThanOrEqual(108);

    const start = performance.now();
    const result = await computeAtlasLayout(nodes, edges);
    const durationMs = performance.now() - start;

    expect(result.nodes).toHaveLength(nodes.length);
    assertFiniteAndNonOverlapping(result.nodes);
    expect(durationMs).toBeLessThan(3000);
  });

  it("debounces rapid streaming layout requests and flushes immediately on completion", async () => {
    vi.useFakeTimers();
    try {
      const scheduler = createDebouncedLayoutScheduler(150);
      const calls: string[] = [];

      scheduler.schedule(() => {
        calls.push("partial-1");
      });
      scheduler.schedule(() => {
        calls.push("partial-2");
      });
      scheduler.schedule(() => {
        calls.push("partial-3");
      });

      expect(calls).toEqual([]);
      vi.advanceTimersByTime(149);
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(calls).toEqual(["partial-3"]);

      scheduler.schedule(() => {
        calls.push("partial-4");
      });
      scheduler.flush(() => {
        calls.push("final");
      });
      expect(calls).toEqual(["partial-3", "final"]);

      vi.advanceTimersByTime(500);
      expect(calls).toEqual(["partial-3", "final"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
