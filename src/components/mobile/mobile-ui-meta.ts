import type {
  AtlasEdgeRelation,
  AtlasNodeKind,
  DocumentFormat,
  SourceAnchor,
} from "@/types/atlas";

export interface MobileNodeKindStyle {
  label: string;
  dotClass: string;
  barClass: string;
  textClass: string;
}

export const MOBILE_KIND_STYLE: Record<AtlasNodeKind, MobileNodeKindStyle> = {
  root: {
    label: "TÀI LIỆU",
    dotClass: "bg-accent-amber",
    barClass: "bg-accent-amber",
    textClass: "text-accent-amber-text",
  },
  section: {
    label: "PHẦN",
    dotClass: "bg-accent-stone",
    barClass: "bg-accent-stone",
    textClass: "text-accent-stone",
  },
  concept: {
    label: "KHÁI NIỆM",
    dotClass: "bg-accent-sand",
    barClass: "bg-accent-sand",
    textClass: "text-accent-sand",
  },
  evidence: {
    label: "BẰNG CHỨNG",
    dotClass: "bg-accent-sage",
    barClass: "bg-accent-sage",
    textClass: "text-accent-sage",
  },
  question: {
    label: "CÂU HỎI",
    dotClass: "bg-accent-terracotta",
    barClass: "bg-accent-terracotta",
    textClass: "text-accent-terracotta",
  },
};

export const MOBILE_RELATION_META: Record<
  Exclude<AtlasEdgeRelation, "hierarchy">,
  {
    label: string;
    badgeClass: string;
  }
> = {
  supports: {
    label: "Củng cố",
    badgeClass: "border-accent-sage/60 bg-accent-sage/10 text-accent-sage",
  },
  contrasts: {
    label: "Đối lập",
    badgeClass:
      "border-accent-terracotta/60 bg-accent-terracotta/10 text-accent-terracotta",
  },
  references: {
    label: "Liên quan",
    badgeClass:
      "border-border-accent bg-accent-amber-soft text-accent-amber-text",
  },
};

export function formatMobileUnitLabel(
  format: DocumentFormat,
  unitIndex: number,
): string {
  const padded = String(Math.max(1, unitIndex)).padStart(2, "0");
  return format === "pptx" ? `sl. ${padded}` : `p. ${padded}`;
}

export function formatMobileAnchorChip(
  anchor: SourceAnchor | null | undefined,
  fallbackFormat: DocumentFormat,
  fallbackUnitRange: readonly [number, number],
): string {
  if (anchor) {
    const fmt: DocumentFormat =
      anchor.unitKind === "pptx-slide" ? "pptx" : "pdf";
    return formatMobileUnitLabel(fmt, anchor.unitIndex);
  }
  const [start, end] = fallbackUnitRange;
  if (start === end) {
    return formatMobileUnitLabel(fallbackFormat, start);
  }
  const a = String(Math.max(1, start)).padStart(2, "0");
  const b = String(Math.max(1, end)).padStart(2, "0");
  return fallbackFormat === "pptx" ? `sl. ${a}–${b}` : `p. ${a}–${b}`;
}
