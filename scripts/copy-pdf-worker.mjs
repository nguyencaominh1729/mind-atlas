import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");

const sourceWorker = resolve(
  projectRoot,
  "node_modules",
  "pdfjs-dist",
  "build",
  "pdf.worker.min.mjs",
);
const targetDir = resolve(projectRoot, "public");
const targetWorker = resolve(targetDir, "pdf.worker.min.mjs");

if (!existsSync(sourceWorker)) {
  console.error(
    `[copy-pdf-worker] Missing PDF.js worker at: ${sourceWorker}\n` +
      `Run "npm install" to ensure pdfjs-dist is installed.`,
  );
  process.exit(1);
}

mkdirSync(targetDir, { recursive: true });

let needsCopy = true;
if (existsSync(targetWorker)) {
  const srcStat = statSync(sourceWorker);
  const dstStat = statSync(targetWorker);
  if (srcStat.size === dstStat.size && srcStat.mtimeMs <= dstStat.mtimeMs) {
    needsCopy = false;
  }
}

if (needsCopy) {
  copyFileSync(sourceWorker, targetWorker);
  console.log("[copy-pdf-worker] Copied pdf.worker.min.mjs -> public/pdf.worker.min.mjs");
} else {
  console.log("[copy-pdf-worker] public/pdf.worker.min.mjs is already up to date.");
}
