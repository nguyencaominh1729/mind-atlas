"use client";

import { motion } from "framer-motion";
import type { NormalizedRect } from "@/types/atlas";

interface AnchorHighlightOverlayProps {
  rects: readonly NormalizedRect[];
  pulseNonce: number;
  confidence?: number;
  label?: string;
}

/**
 * Renders resolution-independent normalized 0..1 highlight rectangles in
 * Archival Amber (#E59A3C) that stay pixel-locked across all zoom levels.
 */
export function AnchorHighlightOverlay({
  rects,
  pulseNonce,
  confidence,
  label,
}: AnchorHighlightOverlayProps) {
  if (rects.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
      aria-label={label ?? "Đoạn trích dẫn đang được đánh dấu"}
    >
      {rects.map((rect, index) => (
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
          style={{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${Math.max(rect.w * 100, 0.4)}%`,
            height: `${Math.max(rect.h * 100, 0.8)}%`,
          }}
          className="absolute rounded-[3px] border border-accent-amber bg-accent-amber-soft shadow-[0_0_0_1px_rgba(229,154,60,0.22)]"
        >
          {index === 0 && confidence !== undefined ? (
            <span className="absolute -top-5 left-0 inline-flex items-center rounded-[4px] border border-border-accent bg-surface-base px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums tracking-[0.04em] text-accent-amber">
              {Math.round(confidence * 100)}%
            </span>
          ) : null}
        </motion.div>
      ))}
    </div>
  );
}
