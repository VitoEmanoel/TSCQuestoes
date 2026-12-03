"use client";

// Figuras da prova na importação: achadas no PDF, recortadas no navegador e ligadas às questões.
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  type ImportedQuestion,
  MISSING_OPTION,
  recalculateQuestionWarnings,
} from "@/lib/exam-import";
import { cropCanvas, readLayout, renderPage } from "@/lib/pdf-browser";
import {
  assignFigures,
  type Box,
  cleanFigureBoxes,
  findQuestionHeaders,
  IMAGE_MARKER,
  insertMarkers,
  questionRegions,
} from "@/lib/pdf-layout";
import { parseRichText } from "@/lib/rich-text";

/** "statement" = enunciado; letra = alternativa. */
export type ImageTarget = string;

export type ReviewImage = {
  id: string;
  label: string;
  target: ImageTarget;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  caption: string;
  /** só nas achadas automaticamente: a linha logo abaixo da figura, para pôr o marcador no lugar */
  textBelow?: string | null;
};

export const CROP_SCALE = 2;

let counter = 0;
export function newImageId(): string {
  counter += 1;
  return `img-${Date.now().toString(36)}-${counter}`;
}

export function makeImage(
  label: string,
  target: ImageTarget,
  cropped: { blob: Blob; width: number; height: number },
  textBelow?: string | null,
): ReviewImage {
  return {
    id: newImageId(),
    label,
    target,
    blob: cropped.blob,
    url: URL.createObjectURL(cropped.blob),
    width: cropped.width,
    height: cropped.height,
    caption: "",
    ...(textBelow !== undefined ? { textBelow } : {}),
  };
}

/** Páginas desenhadas em escala de recorte, guardadas para não desenhar a mesma página duas vezes. */
export function pageCache(doc: PDFDocumentProxy) {
  const pages = new Map<number, Promise<HTMLCanvasElement>>();
  return (page: number) => {
    let canvas = pages.get(page);
    if (!canvas) {
      canvas = renderPage(doc, page, CROP_SCALE);
      pages.set(page, canvas);
    }
    return canvas;
  };
}

export type DetectedFigures = {
  images: ReviewImage[];
  /** páginas de cada questão no PDF, para abrir o recorte manual no lugar certo */
  pagesByLabel: Record<string, number[]>;
};

/** Acha as figuras de cada questão no PDF da prova e recorta todas. */
export async function detectFigures(
  doc: PDFDocumentProxy,
  questions: ImportedQuestion[],
): Promise<DetectedFigures> {
  const layout = await readLayout(doc);
  const headers = findQuestionHeaders(layout.pieces, layout.pages);
  const regions = questionRegions(headers, layout.pages);
  const boxes = cleanFigureBoxes(layout.images, layout.pages);
  const figures = assignFigures(regions, boxes, layout.pieces);
  const pagesByLabel: Record<string, number[]> = {};
  for (const [label, segments] of regions) {
    pagesByLabel[label] = [...new Set(segments.map((segment) => segment.page))].sort(
      (a, b) => a - b,
    );
  }
  const byLabel = new Map(questions.map((question) => [question.label, question]));
  const page = pageCache(doc);
  const images: ReviewImage[] = [];
  for (const [label, found] of figures) {
    const question = byLabel.get(label);
    if (!question) {
      continue;
    }
    for (const figure of found) {
      const letters = question.options.map((option) => option.letter);
      const target = figure.option && letters.includes(figure.option) ? figure.option : "statement";
      const cropped = await cropCanvas(await page(figure.box.page), figure.box, CROP_SCALE);
      images.push(
        makeImage(label, target, cropped, target === "statement" ? figure.textBelow : undefined),
      );
    }
  }
  return { images, pagesByLabel };
}

/** Recorta um retângulo (em pontos) de uma página. */
export async function cropBox(
  page: (number: number) => Promise<HTMLCanvasElement>,
  box: Box,
): Promise<{ blob: Blob; width: number; height: number }> {
  return cropCanvas(await page(box.page), box, CROP_SCALE, 0);
}

export function countMarkers(source: string): number {
  return parseRichText(source).filter((block) => block.kind === "image").length;
}

/**
 * Põe as figuras no texto das questões: marcadores no enunciado (antes da linha que vinha abaixo
 * da figura) e, na alternativa que é só desenho, o marcador no lugar do aviso de "não encontrada".
 */
export function applyFigures(
  questions: ImportedQuestion[],
  images: ReviewImage[],
): ImportedQuestion[] {
  return questions.map((question) => {
    const own = images.filter((image) => image.label === question.label);
    if (own.length === 0) {
      return question;
    }
    let statementMd = question.statementMd;
    const automatic = own.filter(
      (image) => image.target === "statement" && image.textBelow !== undefined,
    );
    if (automatic.length > 0 && countMarkers(statementMd) === 0) {
      statementMd = insertMarkers(
        statementMd,
        automatic.map((image) => image.textBelow ?? null),
      );
    }
    const options = question.options.map((option) => {
      const hasImage = own.some((image) => image.target === option.letter);
      const text = option.textMd.trim();
      return hasImage && (text.length === 0 || text === MISSING_OPTION)
        ? { ...option, textMd: IMAGE_MARKER }
        : option;
    });
    const updated = { ...question, statementMd, options };
    return { ...updated, warnings: recalculateQuestionWarnings(updated) };
  });
}
