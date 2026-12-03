"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import { PdfCropDialog } from "@/components/pdf-crop-dialog";
import { type PreviewImage, QuestionPreview } from "@/components/question-preview";
import { buttonSmallSecondary, panel } from "@/components/ui";
import type { ImportedQuestion, ImportedStandard, ImportPreview } from "@/lib/exam-import";
import {
  cropBox,
  type ImageTarget,
  makeImage,
  pageCache,
  type ReviewImage,
} from "@/lib/import-figures";
import {
  type ImageAnchor,
  paragraphLabel,
  placeStatementImage,
  readStatementLayout,
} from "@/lib/image-position";
import type { Box } from "@/lib/pdf-layout";
import { IMAGE_MARKER } from "@/lib/pdf-layout";

const FIELD =
  "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-accent focus:ring-4 focus:ring-accent/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

// o servidor aceita até 2 MB por imagem e até 10 por enunciado ou alternativa
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_PER_TARGET = 10;

function targetName(target: ImageTarget): string {
  return target === "statement" ? "Enunciado" : `Alternativa ${target}`;
}

function toPreview(images: ReviewImage[]): PreviewImage[] {
  return images.map(({ url, width, height, caption }) => ({ url, width, height, caption }));
}

async function readImageFile(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  if (!["image/png", "image/jpeg"].includes(file.type)) {
    throw new Error("Envie uma imagem PNG ou JPEG.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("A imagem passa de 2 MB.");
  }
  const bitmap = await createImageBitmap(file);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return { blob: file, ...size };
}

/**
 * Revisão da prova importada: lista das questões, editor da questão escolhida e, ao lado, a
 * questão como o aluno vai ver (com as figuras).
 */
export function ImportReview({
  preview,
  images,
  onImagesChange,
  updateQuestion,
  pdf,
  pagesByLabel,
  figureStatus,
}: {
  preview: ImportPreview;
  images: ReviewImage[];
  onImagesChange: (next: ReviewImage[]) => void;
  updateQuestion: (
    label: string,
    updater: (question: ImportedQuestion) => ImportedQuestion,
  ) => void;
  pdf: PDFDocumentProxy | null;
  pagesByLabel: Record<string, number[]>;
  figureStatus: string | null;
}) {
  const [selectedLabel, setSelectedLabel] = useState(preview.questions[0]?.label ?? "");
  const [showAnswer, setShowAnswer] = useState(true);
  const [cropOpen, setCropOpen] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const statementRef = useRef<HTMLTextAreaElement>(null);
  const loadPage = useMemo(() => (pdf ? pageCache(pdf) : null), [pdf]);

  const index = Math.max(
    0,
    preview.questions.findIndex((question) => question.label === selectedLabel),
  );
  const question = preview.questions[index];
  const label = question?.label ?? "";

  const ownImages = useMemo(() => images.filter((image) => image.label === label), [images, label]);
  const imagesFor = (target: ImageTarget) => ownImages.filter((image) => image.target === target);
  const optionImages = useMemo(() => {
    const result: Record<string, PreviewImage[]> = {};
    for (const image of ownImages) {
      if (image.target !== "statement") {
        (result[image.target] ??= []).push(...toPreview([image]));
      }
    }
    return result;
  }, [ownImages]);

  if (!question) {
    return null;
  }

  const targets: { value: ImageTarget; label: string }[] = [
    { value: "statement", label: "Enunciado" },
    ...question.options.map((option) => ({
      value: option.letter,
      label: `Alternativa ${option.letter}`,
    })),
  ];

  const addImage = (
    target: ImageTarget,
    cropped: { blob: Blob; width: number; height: number },
  ) => {
    if (imagesFor(target).length >= MAX_PER_TARGET) {
      throw new Error(`${targetName(target)} já tem ${MAX_PER_TARGET} imagens.`);
    }
    onImagesChange([...images, makeImage(label, target, cropped)]);
  };

  const onCrop = async (box: Box, target: ImageTarget) => {
    if (!loadPage) {
      throw new Error("Envie o PDF da prova para recortar.");
    }
    addImage(target, await cropBox(loadPage, box));
  };

  const onUpload = (target: ImageTarget) => async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    try {
      setImageError(null);
      addImage(target, await readImageFile(file));
    } catch (error) {
      setImageError(error instanceof Error ? error.message : "Não consegui ler a imagem.");
    }
  };

  const patchImage = (id: string, patch: Partial<ReviewImage>) => {
    onImagesChange(images.map((image) => (image.id === id ? { ...image, ...patch } : image)));
  };

  const removeImage = (id: string) => {
    const removed = images.find((image) => image.id === id);
    if (removed) {
      URL.revokeObjectURL(removed.url);
    }
    onImagesChange(images.filter((image) => image.id !== id));
  };

  const moveImage = (id: string, direction: -1 | 1) => {
    const current = images.find((image) => image.id === id);
    if (!current) {
      return;
    }
    const siblings = images.filter(
      (image) => image.label === current.label && image.target === current.target,
    );
    const position = siblings.indexOf(current);
    const other = siblings[position + direction];
    if (!other) {
      return;
    }
    const next = [...images];
    const a = next.indexOf(current);
    const b = next.indexOf(other);
    [next[a], next[b]] = [next[b], next[a]];
    onImagesChange(next);
  };

  const statementImages = imagesFor("statement");
  const layout = readStatementLayout(question.statementMd, statementImages.length);

  /** Põe a imagem do enunciado depois do parágrafo escolhido (mexe no marcador e na ordem). */
  const placeImage = (id: string, anchor: ImageAnchor) => {
    const position = statementImages.findIndex((image) => image.id === id);
    const placed = placeStatementImage(
      question.statementMd,
      statementImages.length,
      position,
      anchor,
    );
    if (!placed) {
      return;
    }
    // as imagens primeiro: trocar as imagens remonta a prévia a partir do texto de antes, e o
    // texto novo do enunciado tem de ser a última mudança para não se perder
    if (placed.order.some((old, position) => old !== position)) {
      const reordered = placed.order.map((old) => statementImages[old]);
      let next = 0;
      onImagesChange(
        images.map((image) =>
          image.label === label && image.target === "statement" ? reordered[next++] : image,
        ),
      );
    }
    updateQuestion(label, (q) => ({ ...q, statementMd: placed.statement }));
  };

  const insertMarker = () => {
    const textarea = statementRef.current;
    const text = question.statementMd;
    const at = textarea ? textarea.selectionStart : text.length;
    const before = text.slice(0, at);
    const after = text.slice(at);
    const piece = `${before.length > 0 && !before.endsWith("\n") ? "\n" : ""}${IMAGE_MARKER}${
      after.startsWith("\n") || after.length === 0 ? "" : "\n"
    }`;
    updateQuestion(label, (q) => ({ ...q, statementMd: before + piece + after }));
  };

  const selectCorrect = (letter: string) =>
    updateQuestion(label, (q) => ({
      ...q,
      status: "VALID",
      options: q.options.map((option) => ({ ...option, isCorrect: option.letter === letter })),
    }));

  const setStatus = (status: "VALID" | "ANULADA") =>
    updateQuestion(label, (q) => ({
      ...q,
      status,
      options:
        status === "ANULADA"
          ? q.options.map((option) => ({ ...option, isCorrect: false }))
          : q.options,
    }));

  const updateStandard = (stdIndex: number, patch: Partial<ImportedStandard>) =>
    updateQuestion(label, (q) => ({
      ...q,
      standards: q.standards.map((std, i) => (i === stdIndex ? { ...std, ...patch } : std)),
    }));

  const go = (step: number) => {
    const next = preview.questions[index + step];
    if (next) {
      setSelectedLabel(next.label);
    }
  };
  const nextWithWarning = () => {
    const ordered = [
      ...preview.questions.slice(index + 1),
      ...preview.questions.slice(0, index + 1),
    ];
    const found = ordered.find((q) => q.warnings.length > 0);
    if (found) {
      setSelectedLabel(found.label);
    }
  };

  const suggestedPages = pagesByLabel[label] ?? [];

  return (
    <section className={`${panel} flex flex-col gap-4`}>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Revisão antes de criar a prova</h2>
        <p className="text-sm">
          {preview.total} questões encontradas: {preview.objectives} objetivas e{" "}
          {preview.discursives} discursivas
          {preview.anuladas > 0 ? `, ${preview.anuladas} anuladas no gabarito` : ""}.{" "}
          {preview.withWarnings > 0
            ? `${preview.withWarnings} precisam de atenção.`
            : "Nenhum aviso."}{" "}
          {images.length > 0
            ? `${images.length} ${images.length === 1 ? "figura" : "figuras"} no total.`
            : ""}
        </p>
        {figureStatus ? (
          <p className="text-xs text-zinc-600 dark:text-zinc-400" aria-live="polite">
            {figureStatus}
          </p>
        ) : null}
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          Escolha a questão, corrija o que precisar e confira ao lado como o aluno vai ver. Nada é
          gravado até você clicar em “Criar prova como rascunho”.
        </p>
      </div>
      {preview.warnings.map((warning) => (
        <p key={warning} className="text-alert text-sm">
          {warning}
        </p>
      ))}

      <nav aria-label="Questões da prova" className="flex flex-wrap gap-1">
        {preview.questions.map((item) => {
          const count = images.filter((image) => image.label === item.label).length;
          const selected = item.label === label;
          const correct = item.options.find((option) => option.isCorrect)?.letter;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => setSelectedLabel(item.label)}
              aria-current={selected ? "true" : undefined}
              title={item.warnings.join(" ") || `Questão ${item.label}`}
              className={`min-h-9 min-w-11 rounded-md border px-1.5 py-1 text-xs font-semibold transition-colors ${
                selected
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : item.warnings.length > 0
                    ? "border-alert/60 bg-alert/10 text-zinc-900 dark:text-zinc-100"
                    : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              }`}
            >
              {item.label}
              <span className="block text-[10px] font-normal opacity-80">
                {item.status === "ANULADA"
                  ? "anul."
                  : item.type === "OBJECTIVE"
                    ? (correct ?? "—")
                    : "disc."}
                {count > 0 ? ` · ${count} img` : ""}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-auto text-base font-semibold">
              Editando a questão {label}
              <span className="ml-2 text-sm font-normal text-zinc-600 dark:text-zinc-400">
                {index + 1} de {preview.questions.length}
              </span>
            </h3>
            <button
              type="button"
              onClick={() => go(-1)}
              disabled={index === 0}
              className={buttonSmallSecondary}
            >
              ‹ Anterior
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              disabled={index === preview.questions.length - 1}
              className={buttonSmallSecondary}
            >
              Próxima ›
            </button>
            {preview.withWarnings > 0 ? (
              <button type="button" onClick={nextWithWarning} className={buttonSmallSecondary}>
                Próxima com aviso
              </button>
            ) : null}
          </div>

          {question.warnings.map((warning) => (
            <p key={warning} className="text-alert text-sm font-medium">
              {warning}
            </p>
          ))}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-semibold">Área</span>
              <select
                value={question.area}
                onChange={(event) =>
                  updateQuestion(label, (q) => ({
                    ...q,
                    area: event.target.value as ImportedQuestion["area"],
                  }))
                }
                className={FIELD}
              >
                <option value="FORMACAO_GERAL">Formação Geral</option>
                <option value="COMPONENTE_ESPECIFICO">Componente Específico</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-semibold">Situação</span>
              <select
                value={question.status}
                onChange={(event) => setStatus(event.target.value as "VALID" | "ANULADA")}
                className={FIELD}
              >
                <option value="VALID">Válida</option>
                <option value="ANULADA">Anulada pelo INEP</option>
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-1 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={`enunciado-${label}`} className="font-semibold">
                Enunciado
              </label>
              <button type="button" onClick={insertMarker} className={buttonSmallSecondary}>
                Inserir lugar da imagem no cursor
              </button>
            </div>
            <textarea
              id={`enunciado-${label}`}
              ref={statementRef}
              rows={10}
              value={question.statementMd}
              onChange={(event) =>
                updateQuestion(label, (q) => ({ ...q, statementMd: event.target.value }))
              }
              className={`${FIELD} font-mono text-xs leading-relaxed`}
            />
            <span className="text-zinc-600 dark:text-zinc-400">
              Cada “{IMAGE_MARKER}” mostra a próxima imagem do enunciado naquele lugar. Imagens sem
              marcador aparecem no fim.
            </span>
          </div>

          {question.type === "OBJECTIVE" ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold">
                Alternativas (clique em “Marcar” para escolher a correta)
              </span>
              {question.options.map((option) => (
                <div
                  key={option.letter}
                  className={`flex flex-col gap-2 rounded-lg border p-2 ${
                    option.isCorrect
                      ? "border-emerald-600 bg-emerald-50/60 dark:border-emerald-500 dark:bg-emerald-950/30"
                      : "border-zinc-200 dark:border-zinc-800"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => selectCorrect(option.letter)}
                      aria-pressed={option.isCorrect}
                      className={`min-h-9 min-w-20 shrink-0 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                        option.isCorrect
                          ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-zinc-950"
                          : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      }`}
                    >
                      {option.isCorrect ? `✓ ${option.letter} (certa)` : `Marcar ${option.letter}`}
                    </button>
                    <textarea
                      rows={2}
                      value={option.textMd}
                      onChange={(event) =>
                        updateQuestion(label, (q) => ({
                          ...q,
                          options: q.options.map((item) =>
                            item.letter === option.letter
                              ? { ...item, textMd: event.target.value }
                              : item,
                          ),
                        }))
                      }
                      aria-label={`Texto da alternativa ${option.letter}`}
                      className={`${FIELD} w-full text-xs`}
                    />
                  </div>
                  {imagesFor(option.letter).length > 0 ? (
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">
                      {imagesFor(option.letter).length}{" "}
                      {imagesFor(option.letter).length === 1 ? "imagem" : "imagens"} nesta
                      alternativa (veja em “Imagens desta questão”).
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <label className="flex max-w-48 flex-col gap-1 text-xs">
                <span className="font-semibold">Valor total (pontos)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={question.valuePoints ?? ""}
                  onChange={(event) => {
                    const raw = event.target.value;
                    updateQuestion(label, (q) => ({
                      ...q,
                      valuePoints: raw === "" ? null : Number(raw),
                    }));
                  }}
                  className={FIELD}
                />
              </label>
              <span className="text-xs font-semibold">Padrão de resposta</span>
              {question.standards.map((std, stdIndex) => (
                <div
                  key={stdIndex}
                  className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-2.5 dark:border-zinc-800"
                >
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-xs">
                      <span>Subitem</span>
                      <input
                        value={std.subItem ?? ""}
                        maxLength={1}
                        placeholder="a"
                        onChange={(event) =>
                          updateStandard(stdIndex, {
                            subItem: event.target.value.trim().toLowerCase() || null,
                          })
                        }
                        className={`${FIELD} w-16`}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span>Pontos</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={std.maxScore ?? ""}
                        onChange={(event) => {
                          const raw = event.target.value;
                          updateStandard(stdIndex, { maxScore: raw === "" ? null : Number(raw) });
                        }}
                        className={`${FIELD} w-24`}
                      />
                    </label>
                    {question.standards.length > 1 ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateQuestion(label, (q) => ({
                            ...q,
                            standards: q.standards.filter((_, i) => i !== stdIndex),
                          }))
                        }
                        className={buttonSmallSecondary}
                      >
                        Remover subitem
                      </button>
                    ) : null}
                  </div>
                  <textarea
                    rows={4}
                    value={std.criteriaMd}
                    onChange={(event) =>
                      updateStandard(stdIndex, { criteriaMd: event.target.value })
                    }
                    aria-label={`Critério do item ${stdIndex + 1}`}
                    className={`${FIELD} font-mono text-xs leading-relaxed`}
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  updateQuestion(label, (q) => ({
                    ...q,
                    standards: [...q.standards, { subItem: null, maxScore: null, criteriaMd: "" }],
                  }))
                }
                className={`${buttonSmallSecondary} self-start`}
              >
                Adicionar subitem
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-sm font-semibold">Imagens desta questão</span>
              <button
                type="button"
                onClick={() => setCropOpen(true)}
                disabled={!pdf}
                title={pdf ? undefined : "Envie o PDF da prova para recortar figuras dele."}
                className={`${buttonSmallSecondary} disabled:opacity-50`}
              >
                Recortar do PDF
              </button>
              <label className={`${buttonSmallSecondary} cursor-pointer`}>
                Enviar imagem
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={onUpload("statement")}
                  className="sr-only"
                />
              </label>
            </div>
            {!pdf ? (
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                Para recortar figuras, envie a prova em PDF (com o botão “Enviar PDF da Prova”).
              </span>
            ) : null}
            {imageError ? (
              <span role="alert" className="text-alert text-xs">
                {imageError}
              </span>
            ) : null}
            {ownImages.length === 0 ? (
              <span className="text-xs text-zinc-600 dark:text-zinc-400">Nenhuma imagem.</span>
            ) : (
              <ul className="flex flex-col gap-2">
                {ownImages.map((image) => {
                  const siblings = imagesFor(image.target);
                  const position = siblings.indexOf(image);
                  return (
                    <li
                      key={image.id}
                      className="flex flex-wrap items-start gap-3 rounded-md border border-zinc-200 p-2 dark:border-zinc-800"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:) */}
                      <img
                        src={image.url}
                        alt=""
                        className="h-20 w-28 shrink-0 rounded border border-zinc-200 bg-white object-contain dark:border-zinc-700"
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={image.target}
                            aria-label="Onde a imagem aparece"
                            onChange={(event) =>
                              patchImage(image.id, { target: event.target.value })
                            }
                            className={`${FIELD} py-1 text-xs`}
                          >
                            {targets.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                          <span className="text-zinc-600 dark:text-zinc-400">
                            {position + 1}ª · {image.width}×{image.height}px
                          </span>
                          <button
                            type="button"
                            onClick={() => moveImage(image.id, -1)}
                            disabled={position === 0}
                            aria-label="Mover para antes"
                            className={buttonSmallSecondary}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            onClick={() => moveImage(image.id, 1)}
                            disabled={position === siblings.length - 1}
                            aria-label="Mover para depois"
                            className={buttonSmallSecondary}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => removeImage(image.id)}
                            className={buttonSmallSecondary}
                          >
                            Remover
                          </button>
                        </div>
                        {image.target === "statement" && layout ? (
                          <label className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold">Posição no enunciado</span>
                            <select
                              value={String(layout.anchors[position] ?? "fim")}
                              onChange={(event) =>
                                placeImage(
                                  image.id,
                                  event.target.value === "fim" ? null : Number(event.target.value),
                                )
                              }
                              className={`${FIELD} max-w-full min-w-0 flex-1 py-1 text-xs`}
                            >
                              <option value="-1">No começo, antes de todo o texto</option>
                              {layout.paragraphs.map((paragraph, paragraphIndex) => (
                                <option key={paragraphIndex} value={paragraphIndex}>
                                  Depois de: “{paragraphLabel(paragraph)}”
                                </option>
                              ))}
                              <option value="fim">No fim da questão (sem lugar marcado)</option>
                            </select>
                          </label>
                        ) : image.target === "statement" ? (
                          <span className="text-zinc-600 dark:text-zinc-400">
                            Há um marcador no meio de uma frase: ajuste o lugar pelo texto do
                            enunciado.
                          </span>
                        ) : null}
                        <input
                          value={image.caption}
                          maxLength={300}
                          placeholder="Legenda / texto alternativo (opcional)"
                          onChange={(event) =>
                            patchImage(image.id, { caption: event.target.value })
                          }
                          className={`${FIELD} py-1 text-xs`}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-2 self-start lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">Como o aluno vai ver</span>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={showAnswer}
                onChange={(event) => setShowAnswer(event.target.checked)}
              />
              Mostrar resposta
            </label>
          </div>
          <div className="max-h-[80vh] overflow-auto rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
            <QuestionPreview
              question={question}
              statementImages={toPreview(imagesFor("statement"))}
              optionImages={optionImages}
              showAnswer={showAnswer}
            />
          </div>
        </aside>
      </div>

      {cropOpen && pdf && loadPage ? (
        <PdfCropDialog
          label={label}
          pageCount={pdf.numPages}
          initialPage={suggestedPages[0] ?? 1}
          suggestedPages={suggestedPages}
          targets={targets}
          defaultTarget="statement"
          loadPage={loadPage}
          onCrop={onCrop}
          onClose={() => setCropOpen(false)}
        />
      ) : null}
    </section>
  );
}
