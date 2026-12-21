"use client";

import dynamic from "next/dynamic";

function StudioBootSkeleton() {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface-void text-text-primary">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border-hairline bg-surface-base px-3">
        <div className="flex items-center gap-2">
          <div className="h-6 w-6 rounded-[5px] border border-border-hairline bg-surface-elevated" />
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            MindAtlas
          </span>
        </div>
        <span className="font-mono text-[11px] text-text-tertiary">
          Đang khởi tạo Studio cục bộ…
        </span>
      </div>
      <div className="atlas-dot-grid flex flex-1 items-center justify-center p-6">
        <div className="rounded-[8px] border border-border-hairline bg-surface-elevated px-5 py-4 font-mono text-[12px] text-text-secondary">
          Đang nạp trình đọc tài liệu &amp; IndexedDB…
        </div>
      </div>
    </div>
  );
}

const MindAtlasStudio = dynamic(
  () => import("@/components/studio/MindAtlasStudio"),
  {
    ssr: false,
    loading: () => <StudioBootSkeleton />,
  },
);

export function StudioClientMount() {
  return <MindAtlasStudio />;
}
