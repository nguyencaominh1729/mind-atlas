"use client";

import { motion } from "framer-motion";
import type { NormalizedRect } from "@/types/atlas";

interface AnchorHighlightOverlayProps {
  rects: readonly NormalizedRect[];
  pulseNonce: number;
  confidence?: number;
  label?: string;
  onClickHighlight?: () => void;
}

/**
 * Renders resolution-independent normalized 0..1 highlight rectangles in
 * Archival Amber (#E59A3C) that stay pixel-locked across all zoom levels.
 * Clicking a highlighted region optionally focuses the linked node on Canvas.
 */
export function AnchorHighlightOverlay({
  rects,
  pulseNonce,
  confidence,
  label,
  onClickHighlight,
}: AnchorHighlightOverlayProps) {
  if (rects.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
      aria-label={label ?? "Đoạn trích dẫn đang được đánh dấu"}
    >
      {rects.map((rect, index) => {
        const boxStyle = {
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${Math.max(rect.w * 100, 0.4)}%`,
          height: `${Math.max(rect.h * 100, 0.8)}%`,
        };

        return (
          <motion.div
            key={`${pulseNonce}-${index}-${rect.x}-${rect.y}`}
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
            className="absolute rounded-[3px] border border-accent-amber bg-accent-amber-soft shadow-[0_0_0_1px_rgba(229,154,60,0.22)]"
          >
            {onClickHighlight ? (
              <button
                type="button"
                onClick={onClickHighlight}
                title="Bấm để tập trung vào nút liên kết trên Knowledge Canvas"
                aria-label="Tập trung vào nút liên kết trên Knowledge Canvas"
                className="pointer-events-auto h-full w-full cursor-pointer rounded-[2px] bg-transparent transition-colors hover:bg-accent-amber/15"
              />
            ) : null}

            {index === 0 && confidence !== undefined ? (
              <span className="pointer-events-none absolute -top-5 left-0 inline-flex items-center rounded-[4px] border border-border-accent bg-surface-base px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums tracking-[0.04em] text-accent-amber">
                {Math.round(confidence * 100)}%
              </span>
            ) : null}
          </motion.div>
        );
      })}
    </div>
  );
}
