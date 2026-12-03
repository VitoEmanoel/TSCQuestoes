"use client";

// Leitura do PDF no navegador (pdf.js): páginas desenhadas, texto com posição e figuras.
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Box, PageSize, TextPiece } from "@/lib/pdf-layout";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    // o worker vem do próprio site (CSP worker-src 'self')
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(
      new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url),
      { type: "module" },
    );
    return pdfjs;
  });
  return pdfjsPromise;
}

export async function openPdf(file: Blob): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  return pdfjs.getDocument({ data }).promise;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export type PdfLayout = { pages: PageSize[]; pieces: TextPiece[]; images: Box[] };

/** Texto com posição e caixas das imagens de todas as páginas, em pontos, origem no topo. */
export async function readLayout(doc: PDFDocumentProxy): Promise<PdfLayout> {
  const pdfjs = await loadPdfJs();
  const { OPS } = pdfjs;
  const imageOps = new Set([
    OPS.paintImageXObject,
    OPS.paintInlineImageXObject,
    OPS.paintImageMaskXObject,
    OPS.paintImageXObjectRepeat,
  ]);
  const pages: PageSize[] = [];
  const pieces: TextPiece[] = [];
  const images: Box[] = [];

  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    pages.push({ width: viewport.width, height: viewport.height });
    const toView = (x: number, y: number) => viewport.convertToViewportPoint(x, y) as number[];

    const text = await page.getTextContent();
    for (const item of text.items) {
      if (!("str" in item) || item.str.length === 0) {
        continue;
      }
      const [x, y] = toView(item.transform[4], item.transform[5]);
      const height = Math.hypot(item.transform[2], item.transform[3]) || item.height;
      pieces.push({ page: number, x, y, width: item.width, height, str: item.str });
    }

    const operators = await page.getOperatorList();
    let ctm: Matrix = IDENTITY;
    const stack: Matrix[] = [];
    operators.fnArray.forEach((fn, index) => {
      const args = operators.argsArray[index] as unknown[];
      if (fn === OPS.save) {
        stack.push(ctm);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() ?? IDENTITY;
      } else if (fn === OPS.transform) {
        ctm = multiply(ctm, args as unknown as Matrix);
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        const matrix = args?.[0] as Matrix | null;
        if (Array.isArray(matrix) && matrix.length === 6) {
          ctm = multiply(ctm, matrix);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() ?? IDENTITY;
      } else if (imageOps.has(fn)) {
        // a imagem ocupa o quadrado unitário transformado pela matriz atual
        const corners = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ].map(([u, v]) =>
          toView(ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]),
        );
        const xs = corners.map((corner) => corner[0]);
        const ys = corners.map((corner) => corner[1]);
        images.push({
          page: number,
          x0: Math.min(...xs),
          y0: Math.min(...ys),
          x1: Math.max(...xs),
          y1: Math.max(...ys),
        });
      }
    });
    page.cleanup();
  }
  return { pages, pieces, images };
}

/** Desenha uma página num canvas, em `scale` pixels por ponto. */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Este navegador não desenha o PDF.");
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  return canvas;
}

export type CroppedImage = { blob: Blob; width: number; height: number };

// o servidor aceita imagens de até 2 MB e 6000 px de lado
const MAX_BYTES = 1_900_000;

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Não consegui gerar a imagem."))),
      type,
      quality,
    ),
  );
}

/** Recorta um pedaço (em pontos) de uma página já desenhada em `scale` px por ponto. */
export async function cropCanvas(
  page: HTMLCanvasElement,
  box: { x0: number; y0: number; x1: number; y1: number },
  scale: number,
  padding = 3,
): Promise<CroppedImage> {
  const sx = Math.max(0, Math.floor((box.x0 - padding) * scale));
  const sy = Math.max(0, Math.floor((box.y0 - padding) * scale));
  const sw = Math.min(page.width - sx, Math.ceil((box.x1 - box.x0 + padding * 2) * scale));
  const sh = Math.min(page.height - sy, Math.ceil((box.y1 - box.y0 + padding * 2) * scale));
  let factor = 1;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * factor));
    canvas.height = Math.max(1, Math.round(sh * factor));
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Este navegador não recorta imagens.");
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(page, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const png = await toBlob(canvas, "image/png");
    if (png.size <= MAX_BYTES) {
      return { blob: png, width: canvas.width, height: canvas.height };
    }
    const jpeg = await toBlob(canvas, "image/jpeg", 0.88);
    if (jpeg.size <= MAX_BYTES) {
      return { blob: jpeg, width: canvas.width, height: canvas.height };
    }
    factor *= 0.7;
  }
  throw new Error("A figura recortada ficou grande demais. Recorte um pedaço menor.");
}
