"use client";

import { type PointerEvent, useEffect, useRef, useState } from "react";
import { buttonPrimary, buttonSecondary, buttonSmallSecondary, textError } from "@/components/ui";
import { CROP_SCALE, type ImageTarget } from "@/lib/import-figures";
import type { Box } from "@/lib/pdf-layout";

type Selection = { x0: number; y0: number; x1: number; y1: number };

const FIELD =
  "rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

/** Mostra uma página do PDF para arrastar um retângulo em volta da figura e mandá-la para a questão. */
export function PdfCropDialog({
  label,
  pageCount,
  initialPage,
  suggestedPages,
  targets,
  defaultTarget,
  loadPage,
  onCrop,
  onClose,
}: {
  label: string;
  pageCount: number;
  initialPage: number;
  suggestedPages: number[];
  targets: { value: ImageTarget; label: string }[];
  defaultTarget: ImageTarget;
  loadPage: (page: number) => Promise<HTMLCanvasElement>;
  onCrop: (box: Box, target: ImageTarget) => Promise<void>;
  onClose: () => void;
}) {
  const [page, setPage] = useState(initialPage);
  const [target, setTarget] = useState<ImageTarget>(defaultTarget);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ width: 1, height: 1 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPage(page)
      .then((source) => {
        const canvas = canvasRef.current;
        if (cancelled || !canvas) {
          return;
        }
        canvas.width = source.width;
        canvas.height = source.height;
        canvas.getContext("2d")?.drawImage(source, 0, 0);
        sizeRef.current = { width: source.width / CROP_SCALE, height: source.height / CROP_SCALE };
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Não consegui desenhar esta página.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [page, loadPage]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const changePage = (next: number) => {
    const clamped = Math.min(pageCount, Math.max(1, next));
    if (clamped !== page) {
      setLoading(true);
      setSelection(null);
      setPage(clamped);
    }
  };

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = point(event);
    dragRef.current = start;
    setSelection({ x0: start.x, y0: start.y, x1: start.x, y1: start.y });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start) {
      return;
    }
    const current = point(event);
    setSelection({
      x0: Math.min(start.x, current.x),
      y0: Math.min(start.y, current.y),
      x1: Math.max(start.x, current.x),
      y1: Math.max(start.y, current.y),
    });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const big = selection && selection.x1 - selection.x0 > 0.01 && selection.y1 - selection.y0 > 0.01;

  const crop = async () => {
    if (!selection || !big) {
      return;
    }
    const { width, height } = sizeRef.current;
    setSaving(true);
    setError(null);
    try {
      await onCrop(
        {
          page,
          x0: selection.x0 * width,
          y0: selection.y0 * height,
          x1: selection.x1 * width,
          y1: selection.y1 * height,
        },
        target,
      );
      setSelection(null);
      setAdded((count) => count + 1);
    } catch (cropError) {
      setError(cropError instanceof Error ? cropError.message : "Não consegui recortar.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Recortar figura do PDF para a questão ${label}`}
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/60 p-2 sm:p-6"
    >
      <div className="flex w-full max-w-5xl flex-col gap-3 overflow-hidden rounded-xl bg-white p-3 text-zinc-900 shadow-xl dark:bg-zinc-950 dark:text-zinc-100">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Recortar figura do PDF · questão {label}</h2>
          <button type="button" onClick={onClose} className={buttonSmallSecondary}>
            Fechar
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => changePage(page - 1)}
            disabled={page <= 1}
            className={buttonSmallSecondary}
          >
            ‹ Página anterior
          </button>
          <span>
            Página {page} de {pageCount}
          </span>
          <button
            type="button"
            onClick={() => changePage(page + 1)}
            disabled={page >= pageCount}
            className={buttonSmallSecondary}
          >
            Próxima página ›
          </button>
          {suggestedPages.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400">
              Páginas da questão:
              {suggestedPages.map((number) => (
                <button
                  key={number}
                  type="button"
                  onClick={() => changePage(number)}
                  aria-pressed={number === page}
                  className={`rounded border px-1.5 py-0.5 ${
                    number === page
                      ? "border-accent bg-accent/10 font-semibold"
                      : "border-zinc-300 dark:border-zinc-700"
                  }`}
                >
                  {number}
                </button>
              ))}
            </span>
          ) : null}
        </div>
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          Arraste o mouse em volta da figura, escolha para onde ela vai e clique em “Adicionar
          recorte”. Dá para recortar várias seguidas.
        </p>
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="relative mx-auto w-full max-w-3xl touch-none select-none">
            <canvas ref={canvasRef} className="block h-auto w-full bg-white" />
            <div
              className="absolute inset-0 cursor-crosshair"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            >
              {selection ? (
                <div
                  className="border-accent bg-accent/15 absolute border-2"
                  style={{
                    left: `${selection.x0 * 100}%`,
                    top: `${selection.y0 * 100}%`,
                    width: `${(selection.x1 - selection.x0) * 100}%`,
                    height: `${(selection.y1 - selection.y0) * 100}%`,
                  }}
                />
              ) : null}
            </div>
            {loading ? (
              <p className="absolute inset-x-0 top-10 text-center text-sm">Desenhando a página…</p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="font-semibold">A figura vai para</span>
            <select
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              className={FIELD}
            >
              {targets.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={crop}
            disabled={!big || saving || loading}
            className={`${buttonPrimary} disabled:opacity-50`}
          >
            {saving ? "Recortando…" : "Adicionar recorte"}
          </button>
          <button type="button" onClick={onClose} className={buttonSecondary}>
            Concluir
          </button>
          {added > 0 ? (
            <span className="text-sm text-emerald-700 dark:text-emerald-400">
              {added} {added === 1 ? "figura adicionada" : "figuras adicionadas"}.
            </span>
          ) : null}
          {error ? (
            <span role="alert" className={textError}>
              {error}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
