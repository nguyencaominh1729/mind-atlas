export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-surface-void px-6">
      <div className="w-full max-w-lg rounded-lg border border-border-hairline bg-surface-elevated p-6">
        <div className="mb-3 flex items-center justify-between border-b border-border-hairline pb-3">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-accent-amber">
            MindAtlas · Studio Bootstrap
          </span>
          <span className="rounded bg-surface-subtle px-2 py-0.5 font-mono text-[11px] tabular-nums text-text-tertiary">
            v0.1.0
          </span>
        </div>
        <h1 className="font-editorial text-2xl font-medium tracking-tight text-text-primary">
          Editorial Knowledge Studio
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          Foundation initialized. Review{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-text-primary">
            docs/DESIGN.md
          </code>{" "}
          and{" "}
          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-text-primary">
            docs/SPEC.md
          </code>{" "}
          before Phase 1 implementation.
        </p>
      </div>
    </main>
  );
}
