import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { splitTwoColumnText } from "@/lib/pdf-columns";

const execFileAsync = promisify(execFile);

export const MAX_PDF_BYTES = 25 * 1024 * 1024;

const PDF_SIGNATURE = "%PDF-";
const BBOX_WORD = /xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)</g;
const HEADER_FOOTER_MARGIN = 40;
const LINE_BUCKET = 2;
const X_BUCKET = 1;

const TWO_COLUMN_HINT =
  /^\s*QUEST[ÃA]O\s+(?:DISCURSIVA\s+)?\d+\s{2,}QUEST[ÃA]O\s+(?:DISCURSIVA\s+)?\d+/imu;

export function isPdfBuffer(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === PDF_SIGNATURE;
}

async function runCommand(cmd: string, args: string[]): Promise<string> {
  // o stdout é lido como UTF-8; o pdftotext do Windows (xpdf) sai em Latin-1 se não for pedido
  const fullArgs = cmd === "pdftotext" ? ["-enc", "UTF-8", ...args] : args;
  const { stdout } = await execFileAsync(cmd, fullArgs, {
    encoding: "utf-8",
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

async function getPageSize(pdfPath: string): Promise<{ width: number; height: number } | null> {
  try {
    const info = await runCommand("pdfinfo", [pdfPath]);
    const match = info.match(/Page size:\s+([\d.]+)\s*x\s*([\d.]+)\s*pts/);
    if (match) {
      return { width: Number(match[1]), height: Number(match[2]) };
    }
  } catch {
    // sem pdfinfo (pdftotext do Windows avulso): o tamanho sai do próprio pdftotext abaixo
  }
  try {
    const bbox = await runCommand("pdftotext", ["-bbox", "-f", "1", "-l", "1", pdfPath, "-"]);
    const match = bbox.match(/<page width="([\d.]+)" height="([\d.]+)"/);
    return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
  } catch {
    return null;
  }
}

async function detectColumnMidpoint(
  pdfPath: string,
  page: number,
  size: { width: number; height: number },
): Promise<number | null> {
  try {
    const bbox = await runCommand("pdftotext", [
      "-bbox",
      "-f",
      String(page),
      "-l",
      String(page),
      pdfPath,
      "-",
    ]);
    const { width, height } = size;
    const searchStart = width * 0.35;
    const searchEnd = width * 0.65;
    const bucketCount = Math.ceil((searchEnd - searchStart) / X_BUCKET);
    const lineBuckets = new Map<number, Set<number>>();

    for (const match of bbox.matchAll(BBOX_WORD)) {
      const xMin = Number(match[1]);
      const yMin = Number(match[2]);
      const xMax = Number(match[3]);
      if (yMin < HEADER_FOOTER_MARGIN || yMin > height - HEADER_FOOTER_MARGIN) {
        continue;
      }
      if (xMax <= searchStart || xMin >= searchEnd) {
        continue;
      }
      const lineKey = Math.round(yMin / LINE_BUCKET);
      const covered = lineBuckets.get(lineKey) ?? new Set<number>();
      const from = Math.max(0, Math.floor((xMin - searchStart) / X_BUCKET));
      const to = Math.min(bucketCount - 1, Math.ceil((xMax - searchStart) / X_BUCKET));
      for (let b = from; b <= to; b += 1) {
        covered.add(b);
      }
      lineBuckets.set(lineKey, covered);
    }

    const totalLines = lineBuckets.size;
    if (totalLines < 5) {
      return Math.round(width * 0.5);
    }

    const coverageCount = new Array<number>(bucketCount).fill(0);
    for (const covered of lineBuckets.values()) {
      for (const b of covered) {
        coverageCount[b] += 1;
      }
    }

    const threshold = totalLines * 0.05;
    let bestStart = -1;
    let bestLength = 0;
    let runStart = -1;

    for (let b = 0; b < bucketCount; b += 1) {
      if (coverageCount[b] <= threshold) {
        if (runStart === -1) {
          runStart = b;
        }
        if (b - runStart + 1 > bestLength) {
          bestLength = b - runStart + 1;
          bestStart = runStart;
        }
      } else {
        runStart = -1;
      }
    }

    if (bestStart === -1 || bestLength * X_BUCKET < 6) {
      return Math.round(width * 0.5);
    }

    const leftEnd = searchStart + bestStart * X_BUCKET;
    const rightStart = searchStart + (bestStart + bestLength) * X_BUCKET;
    return Math.round((leftEnd + rightStart) / 2);
  } catch {
    return Math.round(size.width * 0.5);
  }
}

async function extractTwoColumnPage(
  pdfPath: string,
  page: number,
  size: { width: number; height: number },
): Promise<string> {
  const mid = (await detectColumnMidpoint(pdfPath, page, size)) ?? Math.round(size.width * 0.5);
  const totalWidth = Math.round(size.width);
  const totalHeight = Math.round(size.height);

  const [left, right] = await Promise.all([
    runCommand("pdftotext", [
      "-layout",
      "-f",
      String(page),
      "-l",
      String(page),
      "-x",
      "0",
      "-y",
      "0",
      "-W",
      String(mid),
      "-H",
      String(totalHeight),
      pdfPath,
      "-",
    ]),
    runCommand("pdftotext", [
      "-layout",
      "-f",
      String(page),
      "-l",
      String(page),
      "-x",
      String(mid),
      "-y",
      "0",
      "-W",
      String(Math.max(1, totalWidth - mid)),
      "-H",
      String(totalHeight),
      pdfPath,
      "-",
    ]),
  ]);

  return `${left.trim()}\n\n${right.trim()}`;
}

export async function extractTextFromPdfBuffer(bytes: Buffer): Promise<string> {
  if (!isPdfBuffer(bytes)) {
    throw new Error("Arquivo PDF inválido.");
  }
  const dir = await mkdtemp(join(tmpdir(), "tscq-pdf-"));
  const pdfPath = join(dir, "input.pdf");
  try {
    await writeFile(pdfPath, bytes, { mode: 0o600 });
    const rawAll = await runCommand("pdftotext", ["-layout", pdfPath, "-"]);
    const rawPages = rawAll.split("\f");
    if (rawPages.at(-1)?.trim() === "") {
      rawPages.pop();
    }

    const needsTwoColumn = rawPages.some((pageText) => TWO_COLUMN_HINT.test(pageText));
    const size = needsTwoColumn ? await getPageSize(pdfPath) : null;

    const pages: string[] = [];
    for (let index = 0; index < rawPages.length; index += 1) {
      const pageText = rawPages[index];
      if (TWO_COLUMN_HINT.test(pageText)) {
        // o recorte por coordenadas é do poppler; sem ele, as colunas saem pelo próprio texto
        const split = size
          ? await extractTwoColumnPage(pdfPath, index + 1, size).catch(() => null)
          : null;
        pages.push(split ?? splitTwoColumnText(pageText) ?? pageText.trim());
      } else {
        pages.push(pageText.trim());
      }
    }

    return pages.filter((p) => p.length > 0).join("\n\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
