"use client";

import { motion } from "framer-motion";
import {
  transformNormalizedRectForRotation,
  type ReaderRotation,
} from "@/lib/reader/reader-controls";
import type { NormalizedRect } from "@/types/atlas";

interface AnchorHighlightOverlayProps {
  rects: readonly NormalizedRect[];
  pulseNonce: number;
  confidence?: number;
  label?: string;
  rotation?: ReaderRotation;
  onClickHighlight?: () => void;
}

export interface ReaderPageSearchHighlight {
  id: string;
  rects: readonly NormalizedRect[];
  isActive: boolean;
}

interface SearchHighlightOverlayProps {
  highlights: readonly ReaderPageSearchHighlight[];
  rotation?: ReaderRotation;
  label?: string;
}

/**
 * Renders soft steel-blue normalized 0..1 highlight rectangles for in-document
 * search matches (visually distinct from Archival Amber knowledge citations),
 * staying pixel-locked across zoom levels and 0/90/180/270 PDF rotations.
 */
export function SearchHighlightOverlay({
  highlights,
  rotation = 0,
  label,
}: SearchHighlightOverlayProps) {
  if (highlights.length === 0) return null;

  return (
    <div
      data-testid="reader-search-overlay"
      data-rotation={rotation}
      className="pointer-events-none absolute inset-0 z-[15] overflow-hidden"
      aria-label={label ?? "Kết quả tìm kiếm trong trang"}
    >
      {highlights.map((match) =>
        match.rects.map((rawRect, idx) => {
          const rect =
            rotation === 0
              ? rawRect
              : transformNormalizedRectForRotation(rawRect, rotation);

          return (
            <div
              key={`${match.id}-${idx}`}
              data-testid="reader-search-highlight"
              data-match-id={match.id}
              data-active={match.isActive ? "true" : "false"}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${Math.max(rect.w * 100, 0.6)}%`,
                height: `${Math.max(rect.h * 100, 1.0)}%`,
              }}
              className={`absolute rounded-[3px] transition-colors duration-100 ${
                match.isActive
                  ? "z-10 border-[1.5px] border-[var(--reader-search-active-border)] bg-[var(--reader-search-active-bg)] shadow-[0_0_0_1px_var(--reader-search-active-border)]"
                  : "border border-[var(--reader-search-border)] bg-[var(--reader-search-bg)]"
              }`}
            />
          );
        }),
      )}
    </div>
  );
}

/**
 * Renders resolution-independent normalized 0..1 highlight rectangles in
 * Archival Amber (#E59A3C / #B86E14) that stay pixel-locked across all zoom
 * levels and 0/90/180/270 PDF rotations. Clicking a highlighted region
 * optionally focuses the linked node on Canvas.
 */
export function AnchorHighlightOverlay({
  rects,
  pulseNonce,
  confidence,
  label,
  rotation = 0,
  onClickHighlight,
}: AnchorHighlightOverlayProps) {
  if (rects.length === 0) return null;

  return (
    <div
      data-testid="anchor-highlight-overlay"
      data-rotation={rotation}
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
      aria-label={label ?? "Đoạn trích dẫn đang được đánh dấu"}
    >
      {rects.map((rawRect, index) => {
        const rect =
          rotation === 0
            ? rawRect
            : transformNormalizedRectForRotation(rawRect, rotation);

        const boxStyle = {
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${Math.max(rect.w * 100, 0.4)}%`,
          height: `${Math.max(rect.h * 100, 0.8)}%`,
        };

        return (
          <motion.div
            key={`${pulseNonce}-${rotation}-${index}-${rect.x}-${rect.y}`}
            data-testid="anchor-highlight-box"
            initial={{ opacity: 0.35, scale: 1.015 }}
            animate={{
              opacity: [0.35, 1, 0.88],
              scale: [1.015, 1.005, 1],
            }}
            transition={{
              duration: 0.9,
              ease: "easeOut",
              times: [0, 0.45, 1],
            }}
            style={boxStyle}
            className="absolute rounded-[3px] border border-accent-amber bg-[var(--anchor-highlight-bg)] shadow-[var(--shadow-accent-ring)]"
          >
            {onClickHighlight ? (
              <button
                type="button"
                onClick={onClickHighlight}
                title="Bấm để xem thẻ tương ứng trên bản đồ tri thức"
                aria-label="Xem thẻ tương ứng trên bản đồ tri thức"
                className="pointer-events-auto h-full w-full cursor-pointer rounded-[2px] bg-transparent transition-colors hover:bg-accent-amber/15"
              />
            ) : null}

            {index === 0 && confidence !== undefined ? (
              <span className="pointer-events-none absolute -top-5 left-0 inline-flex items-center rounded-[4px] border border-border-accent bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums tracking-[0.04em] text-accent-amber-text">
                {Math.round(confidence * 100)}%
              </span>
            ) : null}
          </motion.div>
        );
      })}
    </div>
  );
}
