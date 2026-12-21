"use client";

import type { RefObject } from "react";
import {
  Group,
  Panel,
  Separator,
  type PanelImperativeHandle,
} from "react-resizable-panels";
import { SourceReaderPane } from "@/components/reader/SourceReaderPane";
import { StageOneCanvasWorkbench } from "@/components/studio/StageOneCanvasWorkbench";

interface SplitWorkspaceProps {
  readerPanelRef: RefObject<PanelImperativeHandle | null>;
  onReaderCollapsedChange: (collapsed: boolean) => void;
}

export function SplitWorkspace({
  readerPanelRef,
  onReaderCollapsedChange,
}: SplitWorkspaceProps) {
  return (
    <main className="flex min-h-0 flex-1 overflow-hidden">
      <Group
        id="mindatlas-studio-split"
        orientation="horizontal"
        className="h-full w-full"
      >
        <Panel
          id="source-reader"
          panelRef={readerPanelRef}
          defaultSize="40%"
          minSize="26%"
          maxSize="58%"
          collapsible
          collapsedSize="0%"
          onResize={(size) => {
            onReaderCollapsedChange(size.asPercentage < 1);
          }}
        >
          <SourceReaderPane />
        </Panel>

        <Separator
          id="studio-split-separator"
          className="studio-resize-separator"
          aria-label="Điều chỉnh độ rộng giữa trình đọc tài liệu và khu vực làm việc"
        />

        <Panel id="atlas-workbench" minSize="32%">
          <StageOneCanvasWorkbench />
        </Panel>
      </Group>
    </main>
  );
}
