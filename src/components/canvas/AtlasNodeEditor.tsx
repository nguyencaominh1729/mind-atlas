"use client";

import { Check, Lock, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  EDITABLE_NODE_KINDS,
  type AtlasNodeEditPatch,
  type EditableAtlasNodeKind,
} from "@/lib/graph/mutations";
import type { AtlasNodeData, AtlasNodeKind } from "@/types/atlas";

interface AtlasNodeEditorProps {
  nodeId: string;
  data: AtlasNodeData;
  isSoleRoot: boolean;
  onSave: (patch: AtlasNodeEditPatch) => boolean;
  onCancel: () => void;
}

const KIND_OPTIONS: ReadonlyArray<{
  value: EditableAtlasNodeKind;
  label: string;
  dotClass: string;
  activeClass: string;
}> = [
  {
    value: "section",
    label: "Phần",
    dotClass: "bg-accent-stone",
    activeClass: "border-accent-stone/70 bg-surface-subtle text-text-primary",
  },
  {
    value: "concept",
    label: "Khái niệm",
    dotClass: "bg-accent-sand",
    activeClass: "border-accent-sand/70 bg-surface-subtle text-accent-sand",
  },
  {
    value: "evidence",
    label: "Bằng chứng",
    dotClass: "bg-accent-sage",
    activeClass: "border-accent-sage/70 bg-surface-subtle text-accent-sage",
  },
  {
    value: "question",
    label: "Câu hỏi",
    dotClass: "bg-accent-terracotta",
    activeClass: "border-accent-terracotta/70 bg-surface-subtle text-accent-terracotta",
  },
];

function isEditableKind(kind: AtlasNodeKind): kind is EditableAtlasNodeKind {
  return (EDITABLE_NODE_KINDS as readonly string[]).includes(kind);
}

/**
 * Compact inline editorial editor rendered inside AtlasNode with strict
 * `nodrag nokey nopan nowheel` isolation and Modern Web Guidance IME-safe Enter handling.
 */
export function AtlasNodeEditor({
  nodeId,
  data,
  isSoleRoot,
  onSave,
  onCancel,
}: AtlasNodeEditorProps) {
  const titleId = useId();
  const summaryId = useId();
  const keyPointsId = useId();
  const tagsId = useId();

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastCompositionEndAtRef = useRef<number | null>(null);

  const [title, setTitle] = useState(data.title);
  const [summary, setSummary] = useState(data.summary);
  const [kind, setKind] = useState<EditableAtlasNodeKind>(
    isEditableKind(data.kind) ? data.kind : "concept",
  );
  const [keyPointsText, setKeyPointsText] = useState(data.keyPoints.join("\n"));
  const [tagsText, setTagsText] = useState(data.tags.join(", "));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [nodeId]);

  const submitForm = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Tiêu đề nút không được để trống.");
      titleInputRef.current?.focus();
      return;
    }

    const patch: AtlasNodeEditPatch = {
      title: trimmedTitle,
      summary,
      keyPoints: keyPointsText.split(/\r?\n/),
      tags: tagsText.split(","),
      ...(!isSoleRoot && data.kind !== "root" ? { kind } : {}),
    };

    const ok = onSave(patch);
    if (!ok) {
      setError("Không thể lưu thay đổi cho nút này.");
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    submitForm();
  };

  const handleContainerKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
    event.stopPropagation();

    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      submitForm();
    }
  };

  // IME-safe Enter handling for single-line inputs (Vietnamese Telex/VNI & Safari WebKit 165004 safe)
  const handleSingleLineKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      const nativeEvent = event.nativeEvent as KeyboardEvent & {
        keyCode?: number;
      };
      if (nativeEvent.isComposing || nativeEvent.keyCode === 229) {
        return;
      }
      if (
        lastCompositionEndAtRef.current !== null &&
        Math.abs(event.timeStamp - lastCompositionEndAtRef.current) < 50
      ) {
        return;
      }
      submitForm();
    }
  };

  return (
    <form
      data-node-editor="true"
      data-testid="atlas-node-editor"
      onSubmit={handleSubmit}
      onKeyDown={handleContainerKeyDown}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="nodrag nokey nopan nowheel flex flex-col gap-2.5 p-3 text-left"
    >
      {/* Header + Kind Picker */}
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline pb-2">
        <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-accent-amber-text">
          Chỉnh sửa thẻ
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
          aria-label="Hủy chỉnh sửa nút"
          className="nodrag nokey inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors hover:bg-surface-subtle hover:text-text-primary"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      {/* Node Kind Selector (locked for sole root) */}
      <div className="space-y-1">
        <span className="block font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary">
          Loại nút
        </span>
        {data.kind === "root" && isSoleRoot ? (
          <div className="inline-flex items-center gap-1.5 rounded-[5px] border border-border-accent bg-accent-amber-soft px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-accent-amber-text">
            <Lock className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>TÀI LIỆU (nút gốc duy nhất)</span>
          </div>
        ) : (
          <div
            role="group"
            aria-label="Chọn loại nút tri thức"
            className="grid grid-cols-2 gap-1"
          >
            {KIND_OPTIONS.map((opt) => {
              const active = kind === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`node-editor-kind-${opt.value}`}
                  aria-pressed={active}
                  onClick={() => setKind(opt.value)}
                  className={`nodrag nokey inline-flex h-7 items-center gap-1.5 rounded-[5px] border px-2 font-mono text-[10px] font-medium uppercase tracking-[0.06em] transition-colors ${
                    active
                      ? opt.activeClass
                      : "border-border-hairline bg-surface-base text-text-tertiary hover:border-border-default hover:text-text-secondary"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${opt.dotClass}`}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Title */}
      <div className="space-y-1">
        <label
          htmlFor={titleId}
          className="block font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
        >
          Tiêu đề
        </label>
        <input
          ref={titleInputRef}
          id={titleId}
          data-testid="node-editor-title"
          type="text"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (error) setError(null);
          }}
          onCompositionEnd={(e) => {
            lastCompositionEndAtRef.current = e.timeStamp;
          }}
          onKeyDown={handleSingleLineKeyDown}
          placeholder="Nhập tiêu đề nút tri thức…"
          className="nodrag nokey h-8 w-full rounded-[6px] border border-border-default bg-surface-base px-2.5 text-[13px] font-medium text-text-primary placeholder:text-text-disabled focus:border-accent-amber focus:outline-none"
        />
      </div>

      {/* Summary */}
      <div className="space-y-1">
        <label
          htmlFor={summaryId}
          className="block font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
        >
          Tóm tắt
        </label>
        <textarea
          id={summaryId}
          data-testid="node-editor-summary"
          rows={2}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Tóm tắt ngắn gọn 1–3 câu…"
          className="nodrag nokey studio-scroll w-full resize-y rounded-[6px] border border-border-default bg-surface-base px-2.5 py-1.5 text-[13px] leading-[1.5] text-text-primary placeholder:text-text-disabled focus:border-accent-amber focus:outline-none"
        />
      </div>

      {/* Key Points (one per line) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={keyPointsId}
            className="font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
          >
            Ý chính (Key Points)
          </label>
          <span className="font-mono text-[9.5px] text-text-disabled">
            Mỗi dòng 1 ý
          </span>
        </div>
        <textarea
          id={keyPointsId}
          data-testid="node-editor-keypoints"
          rows={2}
          value={keyPointsText}
          onChange={(e) => setKeyPointsText(e.target.value)}
          placeholder="Mỗi dòng là một gạch đầu dòng…"
          className="nodrag nokey studio-scroll w-full resize-y rounded-[6px] border border-border-default bg-surface-base px-2.5 py-1.5 text-[13px] leading-[1.45] text-text-secondary placeholder:text-text-disabled focus:border-accent-amber focus:outline-none"
        />
      </div>

      {/* Tags (comma-separated) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={tagsId}
            className="font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-text-tertiary"
          >
            Thẻ (Tags)
          </label>
          <span className="font-mono text-[9.5px] text-text-disabled">
            Phân tách dấu phẩy
          </span>
        </div>
        <input
          id={tagsId}
          data-testid="node-editor-tags"
          type="text"
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          onCompositionEnd={(e) => {
            lastCompositionEndAtRef.current = e.timeStamp;
          }}
          onKeyDown={handleSingleLineKeyDown}
          placeholder="kien-truc, bang-chung"
          className="nodrag nokey h-7 w-full rounded-[6px] border border-border-default bg-surface-base px-2.5 font-mono text-[11px] text-text-secondary placeholder:text-text-disabled focus:border-accent-amber focus:outline-none"
        />
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-[4px] border border-status-danger/50 bg-status-danger/10 px-2 py-1 text-[11.5px] text-status-danger"
        >
          {error}
        </p>
      ) : null}

      {/* Actions */}
      <div className="flex items-center justify-between gap-2 border-t border-border-hairline pt-2">
        <span className="font-mono text-[9.5px] text-text-disabled">
          Ctrl+Enter lưu · Esc hủy
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="node-editor-cancel"
            onClick={onCancel}
            className="nodrag nokey inline-flex h-7 items-center rounded-[5px] border border-border-default bg-surface-base px-2.5 text-[11.5px] font-medium text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary"
          >
            Hủy
          </button>
          <button
            type="submit"
            data-testid="node-editor-save"
            className="nodrag nokey inline-flex h-7 items-center gap-1 rounded-[5px] bg-accent-amber px-2.5 text-[11.5px] font-medium text-text-on-accent transition-colors hover:bg-accent-amber-hover"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Lưu</span>
          </button>
        </div>
      </div>
    </form>
  );
}
