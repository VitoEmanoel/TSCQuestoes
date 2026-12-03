"use client";

import { useRouter } from "next/navigation";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  type ChangeEvent,
  type MouseEvent,
  useActionState,
  useMemo,
  useRef,
  useState,
} from "react";
import { importExamAction, type ImportState } from "@/app/actions/admin-import";
import { ImportReview } from "@/components/import-review";
import {
  buttonPrimary,
  buttonSecondary,
  buttonSmallSecondary,
  panel,
  textError,
} from "@/components/ui";
import {
  buildImportPreview,
  type ImportedQuestion,
  type ImportPreview,
  parseExamText,
  recalculateQuestionWarnings,
} from "@/lib/exam-import";
import { applyFigures, detectFigures, type ReviewImage } from "@/lib/import-figures";
import { openPdf } from "@/lib/pdf-browser";

const FIELD =
  "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-accent focus:ring-4 focus:ring-accent/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

type TextKey = "prova" | "gabarito" | "padrao";

const MAX_PDF_UPLOAD_BYTES = 25 * 1024 * 1024;

const TEXT_FIELDS: { key: TextKey; label: string; help: string; rows: number }[] = [
  {
    key: "prova",
    label: "Texto da prova",
    help: "Envie o PDF da prova, carregue um .txt ou cole o texto. Cada questão precisa começar com “QUESTÃO 1”, “QUESTÃO DISCURSIVA 1”…",
    rows: 14,
  },
  {
    key: "gabarito",
    label: "Texto do gabarito",
    help: "Envie o PDF do gabarito, carregue um .txt ou cole uma questão por linha (ex.: “QUESTÃO 1 B” ou “12 ANULADA”). Você também pode marcar a correta direto na prévia.",
    rows: 6,
  },
  {
    key: "padrao",
    label: "Padrão de resposta das discursivas (opcional)",
    help: "Envie o PDF do padrão, carregue um .txt ou cole blocos começando por “QUESTÃO DISCURSIVA 1”, com subitens a), b)… quando houver.",
    rows: 8,
  },
];

export function ImportExamForm({
  defaultCourse,
  limits,
}: {
  defaultCourse: string;
  limits: Record<TextKey, number>;
}) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importExamAction, {});
  const [year, setYear] = useState("");
  const [course, setCourse] = useState(defaultCourse);
  const [texts, setTexts] = useState<Record<TextKey, string>>({
    prova: "",
    gabarito: "",
    padrao: "",
  });
  const [customPreview, setCustomPreview] = useState<ImportPreview | null>(null);
  const [images, setImages] = useState<ReviewImage[]>([]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pagesByLabel, setPagesByLabel] = useState<Record<string, number[]>>({});
  const [figureStatus, setFigureStatus] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const imagesRef = useRef<ReviewImage[]>([]);
  const router = useRouter();
  const [changedSincePreview, setChangedSincePreview] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [loadingPdfField, setLoadingPdfField] = useState<TextKey | null>(null);
  const [loadedFiles, setLoadedFiles] = useState<Partial<Record<TextKey, string>>>({});

  const setText = (key: TextKey, value: string) => {
    setTexts((current) => ({ ...current, [key]: value }));
    setChangedSincePreview(true);
  };

  const replaceImages = (next: ReviewImage[]) => {
    const kept = new Set(next.map((image) => image.id));
    for (const image of imagesRef.current) {
      if (!kept.has(image.id)) {
        URL.revokeObjectURL(image.url);
      }
    }
    imagesRef.current = next;
    setImages(next);
  };

  const applyExtractedText = (key: TextKey, extractedText: string): ImportedQuestion[] | null => {
    const nextTexts = { ...texts, [key]: extractedText };
    setTexts(nextTexts);
    if (nextTexts.prova.trim().length > 0) {
      const parsed = parseExamText(nextTexts);
      if (parsed.questions.length > 0) {
        // um texto novo da prova troca as figuras (elas vêm do PDF novo)
        const figures = key === "prova" ? [] : imagesRef.current;
        if (key === "prova") {
          replaceImages([]);
        }
        const questions = applyFigures(parsed.questions, figures);
        setCustomPreview(buildImportPreview({ questions, warnings: parsed.warnings }));
        setChangedSincePreview(false);
        return questions;
      }
    }
    setChangedSincePreview(true);
    return null;
  };

  // lê o PDF da prova no navegador: guarda para o recorte manual e recorta as figuras achadas
  const readFigures = async (file: File, questions: ImportedQuestion[] | null) => {
    setFigureStatus("Procurando figuras no PDF da prova…");
    try {
      const doc = await openPdf(file);
      // pdf.js 6: o documento libera a memória com cleanup(); o worker é compartilhado e continua
      void pdfRef.current?.cleanup();
      pdfRef.current = doc;
      setPdf(doc);
      if (!questions) {
        setFigureStatus(null);
        return;
      }
      const found = await detectFigures(doc, questions);
      replaceImages(found.images);
      setPagesByLabel(found.pagesByLabel);
      setCustomPreview((current) =>
        current
          ? buildImportPreview({
              questions: applyFigures(current.questions, found.images),
              warnings: current.warnings,
            })
          : current,
      );
      const withFigures = new Set(found.images.map((image) => image.label)).size;
      setFigureStatus(
        found.images.length > 0
          ? `${found.images.length} figuras recortadas do PDF automaticamente, em ${withFigures} questões. Confira cada uma: tabelas e gráficos desenhados como texto não são figuras e podem precisar de recorte à mão.`
          : "Nenhuma figura encontrada no PDF. Se alguma questão tiver desenho, use “Recortar do PDF”.",
      );
    } catch {
      setFigureStatus(
        "Não consegui ler as figuras do PDF neste navegador. Ainda dá para enviar imagens à mão.",
      );
    }
  };

  const loadFile = (key: TextKey) => async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf) {
      if (file.size > MAX_PDF_UPLOAD_BYTES) {
        setFileError(`O arquivo PDF “${file.name}” ultrapassa o limite de 25 MB.`);
        return;
      }
      setFileError(null);
      setLoadingPdfField(key);
      try {
        const body = new FormData();
        body.append("arquivo", file);
        body.append("campo", key);
        const response = await fetch("/admin/provas/pdf", {
          method: "POST",
          body,
        });
        const payload = (await response.json().catch(() => null)) as {
          text?: string;
          error?: string;
        } | null;
        if (!response.ok || !payload?.text) {
          setFileError(payload?.error ?? `Não foi possível ler o PDF “${file.name}”.`);
          return;
        }
        setLoadedFiles((current) => ({ ...current, [key]: file.name }));
        const questions = applyExtractedText(key, payload.text);
        if (key === "prova") {
          void readFigures(file, questions);
        }
      } catch {
        setFileError(`Falha ao enviar o PDF “${file.name}”.`);
      } finally {
        setLoadingPdfField(null);
      }
      return;
    }

    if (file.size > limits[key] * 4) {
      setFileError(`O arquivo “${file.name}” é grande demais.`);
      return;
    }
    setFileError(null);
    setLoadedFiles((current) => ({ ...current, [key]: file.name }));
    applyExtractedText(key, await file.text());
  };

  // a análise pelo servidor não conhece as figuras: põe os marcadores delas na prévia
  const preview = useMemo(() => {
    if (customPreview || !state.preview || images.length === 0) {
      return customPreview ?? state.preview;
    }
    return buildImportPreview({
      questions: applyFigures(state.preview.questions, images),
      warnings: state.preview.warnings,
    });
  }, [customPreview, state.preview, images]);
  const canCreate =
    Boolean(preview) && !changedSincePreview && !pending && !loadingPdfField && !creating;

  const changeImages = (next: ReviewImage[]) => {
    replaceImages(next);
    if (preview) {
      setCustomPreview(
        buildImportPreview({
          questions: applyFigures(preview.questions, next),
          warnings: preview.warnings,
        }),
      );
    }
  };

  // com figuras, a prova vai pela rota de envio de arquivos (o formulário só leva texto)
  const createWithImages = async (event: MouseEvent<HTMLButtonElement>) => {
    if (images.length === 0 || !preview) {
      return;
    }
    event.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const body = new FormData();
      body.append("ano", year);
      body.append("curso", course);
      body.append("questoes", JSON.stringify(preview.questions));
      body.append(
        "imagens",
        JSON.stringify(
          images.map(({ id, label, target, caption }) => ({ id, label, target, caption })),
        ),
      );
      for (const image of images) {
        body.append(`arquivo-${image.id}`, image.blob);
      }
      const response = await fetch("/admin/provas/importar", { method: "POST", body });
      const payload = (await response.json().catch(() => null)) as {
        examId?: string;
        error?: string;
      } | null;
      if (!response.ok || !payload?.examId) {
        setCreateError(payload?.error ?? "Não foi possível criar a prova.");
        setCreating(false);
        return;
      }
      router.push(`/admin/provas/${payload.examId}?importada=1`);
    } catch {
      setCreateError("Falha ao enviar a prova. Verifique a conexão e tente de novo.");
      setCreating(false);
    }
  };

  const updateQuestion = (
    label: string,
    updater: (question: ImportedQuestion) => ImportedQuestion,
  ) => {
    if (!preview) {
      return;
    }
    const nextQuestions = preview.questions.map((question) => {
      if (question.label !== label) {
        return question;
      }
      const updated = updater(question);
      return {
        ...updated,
        warnings: recalculateQuestionWarnings(updated),
      };
    });
    setCustomPreview(
      buildImportPreview({
        questions: nextQuestions,
        warnings: preview.warnings,
      }),
    );
  };

  return (
    <form action={action} className="flex flex-col gap-6">
      {preview && !changedSincePreview ? (
        <input type="hidden" name="questoesEditadas" value={JSON.stringify(preview.questions)} />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Ano</span>
          <input
            name="ano"
            inputMode="numeric"
            value={year}
            onChange={(event) => setYear(event.target.value)}
            placeholder="2023"
            className={FIELD}
            required
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Curso</span>
          <input
            name="curso"
            value={course}
            onChange={(event) => setCourse(event.target.value)}
            className={FIELD}
            required
          />
        </label>
      </div>

      <section className={`${panel} flex flex-col gap-3`}>
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">Importar arquivos PDF (ou .txt)</h2>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Clique nos botões abaixo para enviar o PDF da prova, do gabarito e do padrão de
            resposta. O sistema extrai o texto e já monta a prévia editável das questões abaixo.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {TEXT_FIELDS.map((field) => {
            const isLoading = loadingPdfField === field.key;
            const fileName = loadedFiles[field.key];
            const buttonTitle =
              field.key === "prova"
                ? "Enviar PDF da Prova"
                : field.key === "gabarito"
                  ? "Enviar PDF do Gabarito"
                  : "Enviar PDF do Padrão";
            return (
              <label
                key={`upload-${field.key}`}
                className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
                  isLoading
                    ? "border-accent bg-accent/10"
                    : fileName
                      ? "border-emerald-600/60 bg-emerald-500/10"
                      : "hover:border-accent dark:hover:border-accent border-zinc-300 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                }`}
              >
                <span className={`${buttonPrimary} pointer-events-none w-full text-xs`}>
                  {isLoading ? "Lendo PDF..." : buttonTitle}
                </span>
                <span className="max-w-full truncate text-xs text-zinc-600 dark:text-zinc-400">
                  {fileName ? `✓ ${fileName}` : "Aceita arquivo .pdf ou .txt"}
                </span>
                <input
                  type="file"
                  accept=".pdf,.txt,application/pdf,text/plain"
                  disabled={loadingPdfField !== null}
                  onChange={loadFile(field.key)}
                  className="sr-only"
                />
              </label>
            );
          })}
        </div>
      </section>

      {TEXT_FIELDS.map((field) => (
        <div key={field.key} className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`texto-${field.key}`} className="text-sm font-semibold">
              {field.label}
            </label>
            <label className={`${buttonSmallSecondary} tap cursor-pointer font-semibold`}>
              <span>
                {loadingPdfField === field.key
                  ? "Lendo arquivo PDF..."
                  : "Selecionar arquivo .pdf ou .txt"}
              </span>
              <input
                type="file"
                accept=".pdf,.txt,application/pdf,text/plain"
                disabled={loadingPdfField !== null}
                onChange={loadFile(field.key)}
                className="sr-only"
              />
            </label>
          </div>
          <textarea
            id={`texto-${field.key}`}
            name={field.key}
            rows={field.rows}
            value={texts[field.key]}
            onChange={(event) => setText(field.key, event.target.value)}
            maxLength={limits[field.key]}
            className={`${FIELD} font-mono text-xs leading-relaxed`}
            aria-describedby={`ajuda-${field.key}`}
          />
          <p id={`ajuda-${field.key}`} className="text-xs text-zinc-600 dark:text-zinc-400">
            {field.help} {texts[field.key].length.toLocaleString("pt-BR")}/
            {limits[field.key].toLocaleString("pt-BR")} caracteres.
          </p>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          name="etapa"
          value="analisar"
          disabled={pending || loadingPdfField !== null}
          onClick={() => {
            setCustomPreview(null);
            setChangedSincePreview(false);
          }}
          className={buttonSecondary}
        >
          {pending ? "Analisando..." : "Analisar (não grava nada)"}
        </button>
        <button
          type="submit"
          name="etapa"
          value="criar"
          disabled={!canCreate}
          onClick={createWithImages}
          className={`${buttonPrimary} disabled:opacity-50`}
        >
          {creating ? "Criando a prova…" : "Criar prova como rascunho"}
        </button>
        {preview && changedSincePreview ? (
          <span className="text-alert text-sm">
            O texto bruto mudou desde a análise: clique em “Analisar” para atualizar a prévia.
          </span>
        ) : null}
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {fileError || createError || state.error ? (
          <p role="alert" className={textError}>
            {fileError ?? createError ?? state.error}
          </p>
        ) : null}
        {preview ? (
          <ImportReview
            preview={preview}
            images={images}
            onImagesChange={changeImages}
            updateQuestion={updateQuestion}
            pdf={pdf}
            pagesByLabel={pagesByLabel}
            figureStatus={figureStatus}
          />
        ) : null}
      </div>
    </form>
  );
}
