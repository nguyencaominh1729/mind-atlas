"use client";

import {
  BookMarked,
  ClipboardCheck,
  Compass,
  Crosshair,
  Download,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  GitBranchPlus,
  GitCompareArrows,
  GraduationCap,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  Layers,
  Maximize2,
  Moon,
  MoveHorizontal,
  Network,
  PanelLeft,
  PenTool,
  Pencil,
  Play,
  Plus,
  Presentation,
  Redo2,
  RotateCw,
  ScanText,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ZOOM_TIER_META, type ZoomTier } from "@/lib/layout/semantic-zoom";
import { detectScannedUnits } from "@/lib/parsers/scan-detector";
import {
  normalizeVietnameseText,
  searchAtlasNodes,
} from "@/lib/search/node-search";
import { useAtlasStore } from "@/store/useAtlasStore";
import type { AtlasNodeKind, DocumentFormat } from "@/types/atlas";

interface CommandPaletteProps {
  onToggleReader: () => void;
  onTriggerImport: () => void;
}

type PaletteGroup = "nodes" | "documents" | "actions";

type PaletteAction =
  | { type: "focus-node"; nodeId: string }
  | { type: "load-demo" }
  | { type: "select-doc"; documentId: string }
  | { type: "zoom-tier"; tier: ZoomTier }
  | { type: "generate" }
  | { type: "ocr-pdf" }
  | { type: "expand"; nodeId: string }
  | { type: "fit" }
  | { type: "relayout" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "add-node" }
  | { type: "edit-node"; nodeId: string }
  | { type: "delete-node"; nodeId: string }
  | { type: "toggle-reader" }
  | { type: "reader-open-search" }
  | { type: "reader-toggle-drawer" }
  | { type: "reader-rotate-cw" }
  | { type: "reader-fit-width" }
  | { type: "toggle-theme" }
  | { type: "toggle-review" }
  | { type: "onboarding" }
  | { type: "tab"; tab: "canvas" | "outline" | "bench" }
  | { type: "byok" }
  | { type: "privacy" }
  | { type: "cross-atlas" }
  | { type: "export-json" }
  | { type: "export-md" }
  | { type: "export-png" }
  | { type: "export-svg" }
  | { type: "export-canvas" }
  | { type: "export-anki" }
  | { type: "import-json" };

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  title: string;
  subtitle?: string;
  meta?: string;
  shortcut?: string;
  nodeKind?: AtlasNodeKind;
  disabled?: boolean;
  keywords: string;
  icon:
    | "node"
    | "demo"
    | "pdf"
    | "pptx"
    | "generate"
    | "ocr"
    | "expand"
    | "fit"
    | "relayout"
    | "undo"
    | "redo"
    | "add-node"
    | "edit-node"
    | "delete-node"
    | "zoom"
    | "reader"
    | "reader-search"
    | "reader-rotate"
    | "reader-fit-width"
    | "theme"
    | "help"
    | "canvas"
    | "outline"
    | "bench"
    | "key"
    | "privacy"
    | "review"
    | "cross-atlas"
    | "json"
    | "md"
    | "png"
    | "svg"
    | "obsidian-canvas"
    | "anki"
    | "import";
  action: PaletteAction;
}

const KIND_DOT_CLASS: Record<AtlasNodeKind, string> = {
  root: "bg-accent-amber",
  section: "bg-accent-stone",
  concept: "bg-accent-sand",
  evidence: "bg-accent-sage",
  question: "bg-accent-terracotta",
};

const KIND_LABEL: Record<AtlasNodeKind, string> = {
  root: "TÀI LIỆU",
  section: "PHẦN",
  concept: "KHÁI NIỆM",
  evidence: "BẰNG CHỨNG",
  question: "CÂU HỎI",
};

const GROUP_LABELS: Record<PaletteGroup, string> = {
  nodes: "Thẻ tri thức",
  documents: "Tài liệu & Mẫu",
  actions: "Lệnh nhanh Studio",
};

function formatCitationTag(
  format: DocumentFormat,
  unitIndex: number,
): string {
  if (format === "pptx") {
    return `sl. ${String(unitIndex).padStart(2, "0")}`;
  }
  return `p. ${unitIndex}`;
}

export function CommandPalette({
  onToggleReader,
  onTriggerImport,
}: CommandPaletteProps) {
  const open = useAtlasStore((s) => s.commandPaletteOpen);
  const setOpen = useAtlasStore((s) => s.setCommandPaletteOpen);

  const documents = useAtlasStore((s) => s.documents);
  const activeDocument = useAtlasStore((s) => s.activeDocument);
  const activeBlob = useAtlasStore((s) => s.activeBlob);
  const crossSourceDocuments = useAtlasStore((s) => s.crossSourceDocuments);
  const activeReaderDocumentId = useAtlasStore((s) => s.activeReaderDocumentId);
  const units = useAtlasStore((s) => s.units);
  const graph = useAtlasStore((s) => s.graph);
  const isDemoMode = useAtlasStore((s) => s.isDemoMode);
  const selectedNodeId = useAtlasStore((s) => s.selectedNodeId);
  const synthesisStatus = useAtlasStore((s) => s.synthesisState.status);
  const ocrStatus = useAtlasStore((s) => s.ocrState.status);
  const canUndo = useAtlasStore((s) => s.graphHistory.past.length > 0);
  const canRedo = useAtlasStore((s) => s.graphHistory.future.length > 0);
  const theme = useAtlasStore((s) => s.theme);
  const reviewMode = useAtlasStore((s) => s.reviewMode);

  const focusNodeInCanvas = useAtlasStore((s) => s.focusNodeInCanvas);
  const jumpToUnit = useAtlasStore((s) => s.jumpToUnit);
  const selectDocument = useAtlasStore((s) => s.selectDocument);
  const loadInstantDemo = useAtlasStore((s) => s.loadInstantDemo);
  const generateAtlas = useAtlasStore((s) => s.generateAtlas);
  const runPdfOcr = useAtlasStore((s) => s.runPdfOcr);
  const expandNode = useAtlasStore((s) => s.expandNode);
  const requestCanvasFit = useAtlasStore((s) => s.requestCanvasFit);
  const requestCanvasZoomTier = useAtlasStore((s) => s.requestCanvasZoomTier);
  const requestReaderCommand = useAtlasStore((s) => s.requestReaderCommand);
  const relayoutGraph = useAtlasStore((s) => s.relayoutGraph);
  const undoGraph = useAtlasStore((s) => s.undoGraph);
  const redoGraph = useAtlasStore((s) => s.redoGraph);
  const addManualNode = useAtlasStore((s) => s.addManualNode);
  const setEditingNodeId = useAtlasStore((s) => s.setEditingNodeId);
  const deleteNode = useAtlasStore((s) => s.deleteNode);
  const setRightPaneTab = useAtlasStore((s) => s.setRightPaneTab);
  const setByokModalOpen = useAtlasStore((s) => s.setByokModalOpen);
  const setCrossAtlasModalOpen = useAtlasStore((s) => s.setCrossAtlasModalOpen);
  const setOnboardingModalOpen = useAtlasStore((s) => s.setOnboardingModalOpen);
  const toggleTheme = useAtlasStore((s) => s.toggleTheme);
  const toggleReviewMode = useAtlasStore((s) => s.toggleReviewMode);
  const exportWorkspaceJson = useAtlasStore((s) => s.exportWorkspaceJson);
  const exportWorkspaceMarkdown = useAtlasStore((s) => s.exportWorkspaceMarkdown);
  const exportWorkspacePng = useAtlasStore((s) => s.exportWorkspacePng);
  const exportWorkspaceSvg = useAtlasStore((s) => s.exportWorkspaceSvg);
  const exportWorkspaceObsidianCanvas = useAtlasStore(
    (s) => s.exportWorkspaceObsidianCanvas,
  );
  const exportWorkspaceAnkiCsv = useAtlasStore((s) => s.exportWorkspaceAnkiCsv);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastCompositionEndAtRef = useRef<number | null>(null);

  const titleId = useId();
  const inputId = useId();
  const listboxId = useId();

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const closeDialog = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    } else {
      setOpen(false);
    }
  }, [setOpen]);

  // Sync Zustand open flag with native top-layer <dialog>.showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Native close event sync + Modern Web Guidance light-dismiss fallback when `closedby="any"` is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      setQuery("");
      setActiveIndex(0);
      setOpen(false);
    };

    dialog.addEventListener("close", handleClose);

    const supportsClosedBy =
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype;

    if (supportsClosedBy) {
      return () => {
        dialog.removeEventListener("close", handleClose);
      };
    }

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [setOpen]);

  const format: DocumentFormat = activeDocument?.format ?? "pptx";
  const selectedNode = useMemo(
    () => graph?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph, selectedNodeId],
  );
  const isStreaming = synthesisStatus === "streaming";
  const isOcrRunning = ocrStatus === "running";
  const hasGraphNodes = (graph?.nodes.length ?? 0) > 0;
  const hasUnits = Boolean(activeDocument && units.length > 0);
  const activeReaderDocument = useMemo(() => {
    if (
      activeDocument?.workspaceKind === "cross" &&
      crossSourceDocuments.length > 0
    ) {
      return (
        crossSourceDocuments.find((doc) => doc.id === activeReaderDocumentId) ??
        crossSourceDocuments[0] ??
        activeDocument
      );
    }
    return activeDocument;
  }, [activeDocument, crossSourceDocuments, activeReaderDocumentId]);
  const canRotatePdf = Boolean(
    hasUnits && activeReaderDocument?.format === "pdf" && activeBlob,
  );
  const scannedPageCount = useMemo(() => {
    if (activeDocument?.format !== "pdf" || units.length === 0) return 0;
    return detectScannedUnits(units).scannedIndices.length;
  }, [activeDocument?.format, units]);

  const items = useMemo<PaletteItem[]>(() => {
    const normalizedQuery = normalizeVietnameseText(query);
    const queryTokens = normalizedQuery ? normalizedQuery.split(" ").filter(Boolean) : [];
    const matchesKeywords = (text: string): boolean => {
      if (queryTokens.length === 0) return true;
      const hay = normalizeVietnameseText(text);
      return queryTokens.every((tok) => hay.includes(tok));
    };

    const collected: PaletteItem[] = [];

    // 1. Knowledge Nodes (Vietnamese NFD diacritic-insensitive ranked search)
    const graphNodes = graph?.nodes ?? [];
    if (graphNodes.length > 0) {
      const searched = searchAtlasNodes(graphNodes, query);
      const maxNodes = normalizedQuery ? 12 : 6;
      for (const hit of searched.slice(0, maxNodes)) {
        const node = hit.node;
        const primaryAnchor = node.data.anchors[0];
        const citationLabel = primaryAnchor
          ? formatCitationTag(format, primaryAnchor.unitIndex)
          : formatCitationTag(format, node.data.unitRange[0]);

        collected.push({
          id: `node:${node.id}`,
          group: "nodes",
          title: node.data.title,
          subtitle: node.data.summary || node.data.verbatimExcerpt || undefined,
          meta: `${KIND_LABEL[node.data.kind]} · ${citationLabel}`,
          nodeKind: node.data.kind,
          keywords: node.data.title,
          icon: "node",
          action: { type: "focus-node", nodeId: node.id },
        });
      }
    }

    // 2. Saved Documents & Instant Demo
    const docItems: PaletteItem[] = [
      {
        id: "doc:instant-demo",
        group: "documents",
        title: "Instant Demo (0 API call)",
        subtitle: "6 slide kiến trúc MindAtlas · 13 nút & trích dẫn 0..1",
        meta: isDemoMode ? "Đang mở" : "Demo",
        keywords: "instant demo mau mac dinh 0 api call",
        icon: "demo",
        action: { type: "load-demo" },
      },
      ...documents.map((doc): PaletteItem => {
        const isCurrent = !isDemoMode && activeDocument?.id === doc.id;
        const isCrossDoc = doc.workspaceKind === "cross";
        return {
          id: `doc:${doc.id}`,
          group: "documents",
          title: doc.title || doc.fileName,
          subtitle: isCrossDoc
            ? `Cross-Atlas · ${doc.sourceDocumentIds?.length ?? 0} tài liệu nguồn · ${doc.unitCount} đơn vị`
            : `${doc.fileName} · ${doc.unitCount} ${doc.format === "pdf" ? "trang" : "slide"}`,
          meta: isCurrent ? "Đang mở" : isCrossDoc ? "CROSS" : doc.format.toUpperCase(),
          keywords: `${doc.title} ${doc.fileName} ${doc.format} ${isCrossDoc ? "cross atlas da tai lieu" : ""} tai lieu da luu`,
          icon: isCrossDoc ? "cross-atlas" : doc.format === "pptx" ? "pptx" : "pdf",
          action: { type: "select-doc", documentId: doc.id },
        };
      }),
    ];

    for (const item of docItems) {
      if (matchesKeywords(`${item.title} ${item.subtitle ?? ""} ${item.keywords}`)) {
        collected.push(item);
      }
    }

    // 3. Quick Studio Commands
    const tierCommands: PaletteItem[] = (["macro", "meso", "micro"] as const).map(
      (tier: ZoomTier) => ({
        id: `cmd:zoom-${tier}`,
        group: "actions",
        title: `Chuyển mức hiển thị: ${ZOOM_TIER_META[tier].label}`,
        subtitle: ZOOM_TIER_META[tier].description,
        meta: ZOOM_TIER_META[tier].rangeLabel,
        keywords: `zoom tier semantic ${tier} ${ZOOM_TIER_META[tier].label} ${ZOOM_TIER_META[tier].description}`,
        icon: "zoom",
        disabled: !hasGraphNodes,
        action: { type: "zoom-tier", tier },
      }),
    );

    const isSelectedSoleRoot =
      selectedNode?.data.kind === "root" &&
      (graph?.nodes.filter((n) => n.data.kind === "root").length ?? 0) <= 1;

    const actionItems: PaletteItem[] = [
      {
        id: "cmd:toggle-theme",
        group: "actions",
        title: "Chuyển giao diện Sáng / Tối",
        subtitle:
          theme === "dark"
            ? "Đang dùng Archival Dark — bấm để chuyển sang Warm Paper Sáng"
            : "Đang dùng Warm Paper Sáng — bấm để chuyển sang Archival Dark Tối",
        meta: theme === "dark" ? "Đang tối" : "Đang sáng",
        keywords: "theme giao dien sang toi light dark mode warm paper archival charcoal",
        icon: "theme",
        action: { type: "toggle-theme" },
      },
      {
        id: "cmd:onboarding",
        group: "actions",
        title: "Mở hướng dẫn nhanh (4 bước)",
        subtitle: "Xem lại hướng dẫn tải tài liệu, tạo bản đồ, đối chiếu và xuất file",
        keywords: "huong dan onboarding tro giup help 4 buoc bat dau",
        icon: "help",
        action: { type: "onboarding" },
      },
      {
        id: "cmd:undo",
        group: "actions",
        title: "Hoàn tác thao tác bản đồ (Undo)",
        subtitle: canUndo
          ? "Khôi phục trạng thái bản đồ trước thao tác vừa thực hiện"
          : "Chưa có thao tác nào trong lịch sử hoàn tác",
        shortcut: "Ctrl+Z",
        keywords: "undo hoan tac quay lai lich su ctrl z",
        icon: "undo",
        disabled: !canUndo || isStreaming,
        action: { type: "undo" },
      },
      {
        id: "cmd:redo",
        group: "actions",
        title: "Làm lại thao tác bản đồ (Redo)",
        subtitle: canRedo
          ? "Áp dụng lại thao tác vừa hoàn tác trên bản đồ"
          : "Chưa có thao tác nào để làm lại",
        shortcut: "Ctrl+Y",
        keywords: "redo lam lai tien toi lich su ctrl y shift z",
        icon: "redo",
        disabled: !canRedo || isStreaming,
        action: { type: "redo" },
      },
      {
        id: "cmd:add-node",
        group: "actions",
        title: "Thêm thẻ tri thức mới",
        subtitle: selectedNode
          ? `Tạo thẻ con thủ công nối từ "${selectedNode.data.title}"`
          : "Tạo thẻ thủ công mới gắn vào bản đồ hiện tại",
        keywords: "them nut the moi add node tao thu cong manual",
        icon: "add-node",
        disabled: !hasGraphNodes || isStreaming,
        action: { type: "add-node" },
      },
      {
        id: "cmd:edit-node",
        group: "actions",
        title: selectedNode
          ? `Sửa thẻ đang chọn: ${selectedNode.data.title}`
          : "Sửa thẻ đang chọn",
        subtitle: "Chỉnh sửa tiêu đề, tóm tắt, loại thẻ, ý chính và từ khóa",
        keywords: "sua nut the edit node chinh sua tieu de tom tat",
        icon: "edit-node",
        disabled: !selectedNode || isStreaming,
        action: { type: "edit-node", nodeId: selectedNode?.id ?? "" },
      },
      {
        id: "cmd:delete-node",
        group: "actions",
        title: selectedNode
          ? `Xóa thẻ đang chọn: ${selectedNode.data.title}`
          : "Xóa thẻ đang chọn",
        subtitle: isSelectedSoleRoot
          ? "Không thể xóa thẻ gốc duy nhất của bản đồ"
          : "Xóa thẻ và toàn bộ liên kết tới thẻ này (có thể Ctrl+Z)",
        shortcut: "Del",
        keywords: "xoa nut the delete remove node",
        icon: "delete-node",
        disabled: !selectedNode || isSelectedSoleRoot || isStreaming,
        action: { type: "delete-node", nodeId: selectedNode?.id ?? "" },
      },
      {
        id: "cmd:cross-atlas",
        group: "actions",
        title: "Đối chiếu nhiều file (Cross-Atlas)",
        subtitle: "So sánh 2–4 tài liệu nguồn, phát hiện luận điểm củng cố & đối lập xuyên tài liệu",
        keywords: "cross atlas cross-atlas tao da tai lieu multi document doi chieu so sanh nhieu file",
        icon: "cross-atlas",
        disabled: isStreaming,
        action: { type: "cross-atlas" },
      },
      {
        id: "cmd:generate",
        group: "actions",
        title: synthesisStatus === "error" ? "Thử tạo lại bản đồ" : "Tạo bản đồ tri thức",
        subtitle: "Tự động trích xuất luận điểm & trích dẫn từ tài liệu đang mở",
        keywords: "generate retry atlas tao ban do tong hop ai",
        icon: "generate",
        disabled: !hasUnits || isStreaming,
        action: { type: "generate" },
      },
      {
        id: "cmd:ocr-pdf",
        group: "actions",
        title: "Nhận diện chữ trang PDF scan (OCR)",
        subtitle:
          activeDocument?.format === "pdf" && activeBlob
            ? scannedPageCount > 0
              ? `Nhận diện chữ cho ${scannedPageCount} trang ảnh scan bằng Gemini Vision`
              : "Tất cả trang PDF hiện tại đã có lớp chữ (hoặc đã OCR)"
            : "Mở tệp PDF có trang ảnh scan để nhận diện chữ bằng Gemini Vision",
        meta: scannedPageCount > 0 ? `${scannedPageCount} trang` : undefined,
        keywords: "ocr scan pdf anh nhan dien chu gemini vision",
        icon: "ocr",
        disabled:
          activeDocument?.format !== "pdf" ||
          !activeBlob ||
          scannedPageCount === 0 ||
          isOcrRunning,
        action: { type: "ocr-pdf" },
      },
      {
        id: "cmd:expand",
        group: "actions",
        title: selectedNode
          ? `Đào sâu nhánh: ${selectedNode.data.title}`
          : "Đào sâu nhánh đang chọn",
        subtitle: selectedNode
          ? "Phân tích sâu thêm khái niệm, bằng chứng và câu hỏi từ tài liệu gốc"
          : "Hãy chọn 1 thẻ trên bản đồ trước khi đào sâu",
        shortcut: "E",
        keywords: "dao sau nhanh expand deep drilldown mo rong nut",
        icon: "expand",
        disabled: !selectedNode || isStreaming,
        action: { type: "expand", nodeId: selectedNode?.id ?? "" },
      },
      {
        id: "cmd:fit-view",
        group: "actions",
        title: "Vừa khung toàn bộ bản đồ",
        subtitle: "Căn chỉnh khung nhìn vừa toàn bộ các thẻ đang hiển thị",
        shortcut: "0",
        keywords: "fit view vua khung can giua toan bo ban do 0",
        icon: "fit",
        disabled: !hasGraphNodes,
        action: { type: "fit" },
      },
      {
        id: "cmd:relayout",
        group: "actions",
        title: "Tự động sắp xếp lại bản đồ",
        subtitle: "Chạy lại bố cục tự động và gỡ toàn bộ vị trí ghim thủ công",
        keywords: "relayout re-layout all reset ghim elk bo cuc tu dong sap xep",
        icon: "relayout",
        disabled: !hasGraphNodes,
        action: { type: "relayout" },
      },
      ...tierCommands,
      {
        id: "cmd:toggle-reader",
        group: "actions",
        title: "Ẩn / hiện Tài liệu gốc",
        subtitle: "Thu gọn hoặc mở khung đọc tài liệu PDF/PowerPoint bên trái",
        shortcut: "[",
        keywords: "an hien source reader trinh doc tai lieu goc nguon toggle panel",
        icon: "reader",
        action: { type: "toggle-reader" },
      },
      {
        id: "cmd:reader-open-search",
        group: "actions",
        title: "Tìm trong tài liệu gốc",
        subtitle:
          "Mở thanh tìm kiếm văn bản (hỗ trợ tiếng Việt không dấu) ngay trong trình đọc",
        keywords:
          "tim trong tai lieu goc search find in document van ban pdf pptx reader",
        icon: "reader-search",
        disabled: !hasUnits,
        action: { type: "reader-open-search" },
      },
      {
        id: "cmd:reader-toggle-drawer",
        group: "actions",
        title: "Mở/Đóng danh sách trang",
        subtitle:
          "Hiển thị hoặc ẩn ngăn kéo điều hướng nhanh các trang và slide tài liệu",
        keywords:
          "mo dong danh sach trang slide page navigator drawer muc luc reader",
        icon: "reader",
        disabled: !hasUnits,
        action: { type: "reader-toggle-drawer" },
      },
      {
        id: "cmd:reader-rotate-cw",
        group: "actions",
        title: "Xoay trang PDF 90°",
        subtitle: canRotatePdf
          ? "Xoay trang PDF theo chiều kim đồng hồ 90° và giữ nguyên khớp highlight 0..1"
          : "Chỉ khả dụng khi đang mở tệp PDF cục bộ",
        keywords: "xoay trang pdf 90 do rotate clockwise reader",
        icon: "reader-rotate",
        disabled: !canRotatePdf,
        action: { type: "reader-rotate-cw" },
      },
      {
        id: "cmd:reader-fit-width",
        group: "actions",
        title: "Vừa chiều rộng trang đọc",
        subtitle:
          "Tự động căn chỉnh tỷ lệ trang đọc khớp gọn chiều rộng khung trình đọc",
        keywords:
          "vua chieu rong trang doc fit width zoom scale reader",
        icon: "reader-fit-width",
        disabled: !hasUnits,
        action: { type: "reader-fit-width" },
      },
      {
        id: "cmd:tab-canvas",
        group: "actions",
        title: "Chuyển sang tab Bản đồ",
        subtitle: "Xem không gian bản đồ tri thức trực quan",
        keywords: "tab canvas ban do tri thuc do thi",
        icon: "canvas",
        action: { type: "tab", tab: "canvas" },
      },
      {
        id: "cmd:tab-outline",
        group: "actions",
        title: "Chuyển sang tab Dàn ý",
        subtitle: "Xem dàn ý phân cấp và mở đoạn gốc theo từng mục",
        keywords: "tab outline dan y phan cap",
        icon: "outline",
        action: { type: "tab", tab: "outline" },
      },
      {
        id: "cmd:tab-bench",
        group: "actions",
        title: "Anchor Bench · Kiểm tra tọa độ (Dev)",
        subtitle: "Công cụ debug kiểm tra độ chính xác căn chỉnh tọa độ trích dẫn 0..1",
        meta: "DEV",
        keywords: "tab anchor bench kiem tra toa do kiem thu debug dev",
        icon: "bench",
        action: { type: "tab", tab: "bench" },
      },
      {
        id: "cmd:toggle-review-mode",
        group: "actions",
        title: reviewMode
          ? "Tắt Chế độ kiểm duyệt"
          : "Bật Chế độ kiểm duyệt bản đồ",
        subtitle:
          "Đánh dấu nhanh Chính xác / Cần sửa / Thiếu căn cứ / Trùng lặp và lọc nút chưa duyệt",
        keywords: "kiem duyet review mode duyet xac minh verify check",
        icon: "review",
        disabled: !hasGraphNodes,
        action: { type: "toggle-review" },
      },
      {
        id: "cmd:byok-settings",
        group: "actions",
        title: "Mở cài đặt BYOK API Key",
        subtitle: "Quản lý Gemini API Key trong localStorage hoặc sessionStorage trình duyệt",
        keywords: "byok api key settings cai dat khoa gemini sessionstorage localstorage",
        icon: "key",
        action: { type: "byok" },
      },
      {
        id: "cmd:privacy-settings",
        group: "actions",
        title: "Dữ liệu & Quyền riêng tư",
        subtitle: "Xem bảng luồng dữ liệu cục bộ, nơi lưu khóa API và nút xóa khóa ngay",
        keywords: "quyen rieng tu bao mat du lieu privacy security indexeddb localstorage sessionstorage",
        icon: "privacy",
        action: { type: "privacy" },
      },
      {
        id: "cmd:export-json",
        group: "actions",
        title: "Export .mindatlas.json",
        subtitle: "Sao lưu toàn bộ bản đồ, tọa độ ghim, viewport & trạng thái gập nhánh",
        keywords: "export xuat sao luu backup mindatlas json",
        icon: "json",
        disabled: !hasGraphNodes,
        action: { type: "export-json" },
      },
      {
        id: "cmd:export-png",
        group: "actions",
        title: "Export ảnh Retina 2x (.png)",
        subtitle: "Kết xuất ảnh PNG 2x sắc nét các nhánh đang mở để chèn slide/báo cáo",
        keywords: "export xuat anh hinh image png retina 2x slide bao cao",
        icon: "png",
        disabled: !hasGraphNodes,
        action: { type: "export-png" },
      },
      {
        id: "cmd:export-svg",
        group: "actions",
        title: "Export đồ thị Vector (.svg)",
        subtitle: "Xuất SVG thuần dữ liệu giữ bảng màu Editorial & tiếng Việt sắc nét",
        keywords: "export xuat vector svg do thi figma inkscape",
        icon: "svg",
        disabled: !hasGraphNodes,
        action: { type: "export-svg" },
      },
      {
        id: "cmd:export-md",
        group: "actions",
        title: "Export Markdown (.md)",
        subtitle: "Xuất dàn ý phân cấp kèm YAML frontmatter và trích dẫn trang/slide",
        keywords: "export xuat markdown md dan y frontmatter",
        icon: "md",
        disabled: !hasGraphNodes,
        action: { type: "export-md" },
      },
      {
        id: "cmd:export-canvas",
        group: "actions",
        title: "Export Obsidian Canvas (.canvas)",
        subtitle: "Xuất chuẩn JSON Canvas 1.0 giữ nguyên tọa độ, màu nút & hướng cạnh",
        keywords: "export xuat obsidian canvas json knowledge graph",
        icon: "obsidian-canvas",
        disabled: !hasGraphNodes,
        action: { type: "export-canvas" },
      },
      {
        id: "cmd:export-anki",
        group: "actions",
        title: "Export thẻ ôn tập Anki (.csv)",
        subtitle: "Tạo flashcard Front/Back/Tags chuẩn RFC 4180 kèm UTF-8 BOM",
        keywords: "export xuat anki csv flashcard the on tap hoc tap spaced repetition",
        icon: "anki",
        disabled: !hasGraphNodes,
        action: { type: "export-anki" },
      },
      {
        id: "cmd:import-json",
        group: "actions",
        title: "Import .mindatlas.json",
        subtitle: "Khôi phục workspace từ tệp sao lưu .mindatlas.json cục bộ",
        keywords: "import nhap khoi phuc restore mindatlas json",
        icon: "import",
        action: { type: "import-json" },
      },
    ];

    for (const item of actionItems) {
      if (matchesKeywords(`${item.title} ${item.subtitle ?? ""} ${item.keywords}`)) {
        collected.push(item);
      }
    }

    return collected;
  }, [
    query,
    graph,
    format,
    isDemoMode,
    documents,
    activeDocument,
    activeBlob,
    selectedNode,
    hasGraphNodes,
    hasUnits,
    canRotatePdf,
    isStreaming,
    isOcrRunning,
    scannedPageCount,
    synthesisStatus,
    canUndo,
    canRedo,
    theme,
    reviewMode,
  ]);

  const executeItem = useCallback(
    (item: PaletteItem) => {
      if (item.disabled) return;
      closeDialog();
      const { action } = item;
      switch (action.type) {
        case "focus-node": {
          const target = graph?.nodes.find((n) => n.id === action.nodeId);
          if (!target) return;
          const primaryAnchor = target.data.anchors[0];
          if (primaryAnchor) {
            focusNodeInCanvas(target.id, primaryAnchor);
          } else {
            focusNodeInCanvas(target.id);
            jumpToUnit(target.data.unitRange[0]);
          }
          break;
        }
        case "load-demo":
          void loadInstantDemo();
          break;
        case "select-doc":
          void selectDocument(action.documentId);
          break;
        case "zoom-tier":
          requestCanvasZoomTier(action.tier);
          break;
        case "generate":
          void generateAtlas({ mode: "initial" });
          break;
        case "ocr-pdf":
          void runPdfOcr();
          break;
        case "expand":
          if (action.nodeId) void expandNode(action.nodeId);
          break;
        case "fit":
          requestCanvasFit();
          break;
        case "relayout":
          setRightPaneTab("canvas");
          void relayoutGraph({ resetPinned: true });
          break;
        case "undo":
          undoGraph();
          break;
        case "redo":
          redoGraph();
          break;
        case "add-node":
          setRightPaneTab("canvas");
          addManualNode({ parentId: selectedNodeId, openEditor: true });
          break;
        case "edit-node":
          if (action.nodeId) {
            setRightPaneTab("canvas");
            setEditingNodeId(action.nodeId);
          }
          break;
        case "delete-node":
          if (action.nodeId) deleteNode(action.nodeId);
          break;
        case "toggle-reader":
          onToggleReader();
          break;
        case "reader-open-search":
          requestReaderCommand("open-search");
          break;
        case "reader-toggle-drawer":
          requestReaderCommand("toggle-drawer");
          break;
        case "reader-rotate-cw":
          requestReaderCommand("rotate-cw");
          break;
        case "reader-fit-width":
          requestReaderCommand("fit-width");
          break;
        case "toggle-theme":
          toggleTheme();
          break;
        case "toggle-review":
          toggleReviewMode();
          break;
        case "onboarding":
          setOnboardingModalOpen(true);
          break;
        case "tab":
          setRightPaneTab(action.tab);
          break;
        case "byok":
          setByokModalOpen(true, "api-key");
          break;
        case "privacy":
          setByokModalOpen(true, "privacy");
          break;
        case "cross-atlas":
          setCrossAtlasModalOpen(true);
          break;
        case "export-json":
          exportWorkspaceJson();
          break;
        case "export-png":
          void exportWorkspacePng();
          break;
        case "export-svg":
          exportWorkspaceSvg();
          break;
        case "export-md":
          exportWorkspaceMarkdown();
          break;
        case "export-canvas":
          exportWorkspaceObsidianCanvas();
          break;
        case "export-anki":
          exportWorkspaceAnkiCsv();
          break;
        case "import-json":
          onTriggerImport();
          break;
      }
    },
    [
      closeDialog,
      graph,
      focusNodeInCanvas,
      jumpToUnit,
      loadInstantDemo,
      selectDocument,
      requestCanvasZoomTier,
      generateAtlas,
      runPdfOcr,
      expandNode,
      requestCanvasFit,
      requestReaderCommand,
      relayoutGraph,
      undoGraph,
      redoGraph,
      addManualNode,
      selectedNodeId,
      setEditingNodeId,
      deleteNode,
      setRightPaneTab,
      onToggleReader,
      toggleTheme,
      toggleReviewMode,
      setOnboardingModalOpen,
      setByokModalOpen,
      setCrossAtlasModalOpen,
      exportWorkspaceJson,
      exportWorkspacePng,
      exportWorkspaceSvg,
      exportWorkspaceMarkdown,
      exportWorkspaceObsidianCanvas,
      exportWorkspaceAnkiCsv,
      onTriggerImport,
    ],
  );

  const clampedActiveIndex =
    items.length === 0 ? -1 : Math.min(activeIndex, items.length - 1);
  const activeItem =
    clampedActiveIndex >= 0 ? items[clampedActiveIndex] : undefined;

  // Keep active listbox option scrolled smoothly into view during arrow navigation
  useEffect(() => {
    if (!open || !activeItem) return;
    const optionEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${clampedActiveIndex}"]`,
    );
    optionEl?.scrollIntoView({ block: "nearest" });
  }, [open, clampedActiveIndex, activeItem]);

  // Modern Web Guidance: IME-safe Enter handling for Vietnamese/CJK input
  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (items.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % items.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length === 0) return;
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      return;
    }

    if (event.key === "Home") {
      if (items.length === 0) return;
      event.preventDefault();
      setActiveIndex(0);
      return;
    }

    if (event.key === "End") {
      if (items.length === 0) return;
      event.preventDefault();
      setActiveIndex(items.length - 1);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const nativeEvent = event.nativeEvent as KeyboardEvent & { keyCode?: number };
      if (nativeEvent.isComposing || nativeEvent.keyCode === 229) {
        return;
      }
      if (
        lastCompositionEndAtRef.current !== null &&
        Math.abs(event.timeStamp - lastCompositionEndAtRef.current) < 50
      ) {
        return;
      }
      if (activeItem && !activeItem.disabled) {
        executeItem(activeItem);
      }
    }
  };

  const groupedSections = useMemo(() => {
    const order: PaletteGroup[] = ["nodes", "documents", "actions"];
    const result: Array<{
      group: PaletteGroup;
      entries: Array<{ item: PaletteItem; flatIndex: number }>;
    }> = [];
    for (const group of order) {
      const entries: Array<{ item: PaletteItem; flatIndex: number }> = [];
      items.forEach((item, flatIndex) => {
        if (item.group === group) entries.push({ item, flatIndex });
      });
      if (entries.length > 0) {
        result.push({ group, entries });
      }
    }
    return result;
  }, [items]);

  const renderIcon = (item: PaletteItem) => {
    if (item.icon === "node" && item.nodeKind) {
      return (
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${KIND_DOT_CLASS[item.nodeKind]}`}
          aria-hidden="true"
        />
      );
    }
    switch (item.icon) {
      case "demo":
        return <BookMarked className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "cross-atlas":
        return <GitCompareArrows className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "pptx":
        return <Presentation className="h-3.5 w-3.5 shrink-0 text-accent-sage" strokeWidth={1.5} aria-hidden="true" />;
      case "pdf":
        return <FileText className="h-3.5 w-3.5 shrink-0 text-accent-sand" strokeWidth={1.5} aria-hidden="true" />;
      case "generate":
        return <Play className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "ocr":
        return <ScanText className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "expand":
        return <GitBranchPlus className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "fit":
        return <Maximize2 className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "relayout":
        return <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "undo":
        return <Undo2 className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "redo":
        return <Redo2 className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "add-node":
        return <Plus className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.6} aria-hidden="true" />;
      case "edit-node":
        return <Pencil className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "delete-node":
        return <Trash2 className="h-3.5 w-3.5 shrink-0 text-status-danger" strokeWidth={1.5} aria-hidden="true" />;
      case "zoom":
        return <ZoomIn className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "reader":
        return <PanelLeft className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "reader-search":
        return <Search className="h-3.5 w-3.5 shrink-0 text-status-streaming" strokeWidth={1.6} aria-hidden="true" />;
      case "reader-rotate":
        return <RotateCw className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "reader-fit-width":
        return <MoveHorizontal className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "theme":
        return theme === "dark" ? (
          <Sun className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Moon className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
        );
      case "help":
        return <HelpCircle className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "canvas":
        return <Network className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "outline":
        return <Layers className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "bench":
        return <Crosshair className="h-3.5 w-3.5 shrink-0 text-text-secondary" strokeWidth={1.5} aria-hidden="true" />;
      case "key":
        return <KeyRound className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "privacy":
        return <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-success" strokeWidth={1.6} aria-hidden="true" />;
      case "review":
        return <ClipboardCheck className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.6} aria-hidden="true" />;
      case "json":
        return <FileJson className="h-3.5 w-3.5 shrink-0 text-accent-sand" strokeWidth={1.5} aria-hidden="true" />;
      case "png":
        return <FileImage className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      case "svg":
        return <PenTool className="h-3.5 w-3.5 shrink-0 text-accent-sand" strokeWidth={1.5} aria-hidden="true" />;
      case "md":
        return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent-sage" strokeWidth={1.5} aria-hidden="true" />;
      case "obsidian-canvas":
        return <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-accent-stone" strokeWidth={1.5} aria-hidden="true" />;
      case "anki":
        return <GraduationCap className="h-3.5 w-3.5 shrink-0 text-accent-terracotta" strokeWidth={1.5} aria-hidden="true" />;
      case "import":
        return <Upload className="h-3.5 w-3.5 shrink-0 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />;
      default:
        return <Compass className="h-3.5 w-3.5 shrink-0 text-text-tertiary" strokeWidth={1.5} aria-hidden="true" />;
    }
  };

  const closedByProp = { closedby: "any" } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      data-testid="command-palette-dialog"
      aria-labelledby={titleId}
      className="studio-dialog studio-dialog-command overflow-hidden"
      {...closedByProp}
    >
      <h2 id={titleId} className="sr-only">
        Command Palette — Tìm kiếm nút tri thức, tài liệu và lệnh nhanh
      </h2>

      {/* Search Input Header */}
      <div className="flex items-center gap-2.5 border-b border-border-hairline bg-surface-overlay px-3.5 py-2.5">
        <Search
          className="h-4 w-4 shrink-0 text-accent-amber"
          strokeWidth={1.6}
          aria-hidden="true"
        />
        <label htmlFor={inputId} className="sr-only">
          Tìm nút tri thức, tài liệu hoặc lệnh nhanh
        </label>
        <input
          ref={inputRef}
          id={inputId}
          data-testid="command-palette-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-activedescendant={
            activeItem ? `${listboxId}-opt-${clampedActiveIndex}` : undefined
          }
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onCompositionEnd={(e) => {
            lastCompositionEndAtRef.current = e.timeStamp;
          }}
          onKeyDown={handleInputKeyDown}
          placeholder="Tìm nút tri thức (gõ không dấu: kien truc), tài liệu hoặc lệnh nhanh…"
          autoComplete="off"
          spellCheck={false}
          className="h-8 flex-1 bg-transparent text-[13.5px] text-text-primary placeholder:text-text-disabled focus:outline-none"
        />
        {query.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setActiveIndex(0);
              inputRef.current?.focus();
            }}
            aria-label="Xóa từ khóa tìm kiếm"
            className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={closeDialog}
          aria-label="Đóng Command Palette"
          className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-border-default bg-surface-subtle px-1.5 font-mono text-[10px] text-text-secondary transition-colors hover:text-text-primary"
        >
          ESC
        </button>
      </div>

      {/* Results Listbox */}
      <div
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label="Kết quả tìm kiếm Command Palette"
        className="studio-scroll max-h-[min(60vh,420px)] overflow-y-auto overscroll-contain bg-surface-base p-2"
      >
        {groupedSections.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center">
            <Search
              className="h-5 w-5 text-text-disabled"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="text-[13px] font-medium text-text-secondary">
              Không tìm thấy kết quả cho “{query}”
            </p>
            <p className="font-mono text-[11px] text-text-tertiary">
              Thử gõ từ khóa không dấu, số trang/slide hoặc tên lệnh (export, fit, macro…)
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {groupedSections.map((section) => (
              <div key={section.group} role="group" aria-label={GROUP_LABELS[section.group]}>
                <div className="mb-1 flex items-center justify-between px-2">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-text-tertiary">
                    {GROUP_LABELS[section.group]}
                  </span>
                  <span className="font-mono text-[10px] tabular-nums text-text-disabled">
                    {section.entries.length}
                  </span>
                </div>

                <div className="space-y-0.5">
                  {section.entries.map(({ item, flatIndex }) => {
                    const isActive = flatIndex === clampedActiveIndex;
                    return (
                      <button
                        key={item.id}
                        id={`${listboxId}-opt-${flatIndex}`}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        aria-disabled={item.disabled || undefined}
                        data-palette-index={flatIndex}
                        data-palette-item-id={item.id}
                        onMouseMove={() => {
                          if (activeIndex !== flatIndex) {
                            setActiveIndex(flatIndex);
                          }
                        }}
                        onClick={() => {
                          executeItem(item);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[6px] border px-2.5 py-2 text-left transition-colors duration-100 ${
                          item.disabled
                            ? "cursor-not-allowed border-transparent opacity-45"
                            : isActive
                              ? "border-border-accent bg-surface-subtle text-text-primary"
                              : "border-transparent text-text-secondary hover:bg-surface-elevated hover:text-text-primary"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          {renderIcon(item)}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-text-primary">
                            {item.title}
                          </div>
                          {item.subtitle ? (
                            <div className="mt-0.5 truncate text-[11.5px] text-text-tertiary">
                              {item.subtitle}
                            </div>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {item.meta ? (
                            <span className="rounded-[4px] border border-border-hairline bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-text-tertiary">
                              {item.meta}
                            </span>
                          ) : null}
                          {item.shortcut ? (
                            <kbd className="rounded-[4px] border border-border-default bg-surface-overlay px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
                              {item.shortcut}
                            </kbd>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer Hints */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline bg-surface-overlay px-3.5 py-2 font-mono text-[10.5px] text-text-tertiary">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-[4px] border border-border-default bg-surface-subtle px-1 py-0.2 text-text-secondary">
              ↑↓
            </kbd>
            Chọn
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-[4px] border border-border-default bg-surface-subtle px-1 py-0.2 text-text-secondary">
              Enter
            </kbd>
            Thực thi
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-[4px] border border-border-default bg-surface-subtle px-1 py-0.2 text-text-secondary">
              Esc
            </kbd>
            Đóng
          </span>
        </div>

        <span className="inline-flex items-center gap-1 text-text-tertiary">
          <Download className="h-3 w-3 text-accent-amber" strokeWidth={1.5} aria-hidden="true" />
          Hỗ trợ tìm tiếng Việt không dấu (NFD)
        </span>
      </div>
    </dialog>
  );
}
