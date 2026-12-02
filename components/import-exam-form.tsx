"use client";

import { type ChangeEvent, useActionState, useState } from "react";
import { importExamAction, type ImportState } from "@/app/actions/admin-import";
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
  type ImportedStandard,
  type ImportPreview,
  parseExamText,
  recalculateQuestionWarnings,
} from "@/lib/exam-import";

const FIELD =
  "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-accent focus:ring-4 focus:ring-accent/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

type TextKey = "prova" | "gabarito" | "padrao";

const LETTERS = ["A", "B", "C", "D", "E"] as const;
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
  const [expandedLabels, setExpandedLabels] = useState<Record<string, boolean>>({});
  const [changedSincePreview, setChangedSincePreview] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [loadingPdfField, setLoadingPdfField] = useState<TextKey | null>(null);
  const [loadedFiles, setLoadedFiles] = useState<Partial<Record<TextKey, string>>>({});

  const setText = (key: TextKey, value: string) => {
    setTexts((current) => ({ ...current, [key]: value }));
    setChangedSincePreview(true);
  };

  const applyExtractedText = (key: TextKey, extractedText: string) => {
    const nextTexts = { ...texts, [key]: extractedText };
    setTexts(nextTexts);
    if (nextTexts.prova.trim().length > 0) {
      const parsed = parseExamText(nextTexts);
      if (parsed.questions.length > 0) {
        setCustomPreview(buildImportPreview(parsed));
        setChangedSincePreview(false);
        return;
      }
    }
    setChangedSincePreview(true);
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
        applyExtractedText(key, payload.text);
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

  const preview = customPreview ?? state.preview;
  const canCreate = Boolean(preview) && !changedSincePreview && !pending && !loadingPdfField;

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

  const selectCorrectLetter = (label: string, letter: string) => {
    updateQuestion(label, (question) => ({
      ...question,
      status: "VALID",
      options: question.options.map((opt) => ({
        ...opt,
        isCorrect: opt.letter === letter,
      })),
    }));
  };

  const toggleAnulada = (label: string) => {
    updateQuestion(label, (question) => {
      const nextStatus = question.status === "ANULADA" ? "VALID" : "ANULADA";
      return {
        ...question,
        status: nextStatus,
        options:
          nextStatus === "ANULADA"
            ? question.options.map((opt) => ({ ...opt, isCorrect: false }))
            : question.options,
      };
    });
  };

  const updateOptionText = (label: string, letter: string, textMd: string) => {
    updateQuestion(label, (question) => ({
      ...question,
      options: question.options.map((opt) => (opt.letter === letter ? { ...opt, textMd } : opt)),
    }));
  };

  const updateStandardItem = (
    label: string,
    stdIndex: number,
    patch: Partial<ImportedStandard>,
  ) => {
    updateQuestion(label, (question) => ({
      ...question,
      standards: question.standards.map((std, idx) =>
        idx === stdIndex ? { ...std, ...patch } : std,
      ),
    }));
  };

  const addStandardItem = (label: string) => {
    updateQuestion(label, (question) => ({
      ...question,
      standards: [...question.standards, { subItem: null, maxScore: null, criteriaMd: "" }],
    }));
  };

  const removeStandardItem = (label: string, stdIndex: number) => {
    updateQuestion(label, (question) => ({
      ...question,
      standards:
        question.standards.length > 1
          ? question.standards.filter((_, idx) => idx !== stdIndex)
          : question.standards,
    }));
  };

  const toggleExpanded = (label: string) => {
    setExpandedLabels((current) => ({ ...current, [label]: !current[label] }));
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
          className={`${buttonPrimary} disabled:opacity-50`}
        >
          Criar prova como rascunho
        </button>
        {preview && changedSincePreview ? (
          <span className="text-alert text-sm">
            O texto bruto mudou desde a análise: clique em “Analisar” para atualizar a prévia.
          </span>
        ) : null}
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {fileError || state.error ? (
          <p role="alert" className={textError}>
            {fileError ?? state.error}
          </p>
        ) : null}
        {preview ? (
          <section className={`${panel} flex flex-col gap-4`}>
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">Prévia da separação (editável)</h2>
              <p className="text-sm">
                {preview.total} questões encontradas: {preview.objectives} objetivas e{" "}
                {preview.discursives} discursivas
                {preview.anuladas > 0 ? `, ${preview.anuladas} anuladas no gabarito` : ""}.{" "}
                {preview.withWarnings > 0
                  ? `${preview.withWarnings} precisam de atenção na revisão.`
                  : "Nenhum aviso."}
              </p>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Você já pode clicar na letra <strong>A–E</strong> de cada questão objetiva para
                sinalizar a resposta correta (ou marcar como <strong>Anulada</strong>) e clicar em{" "}
                <strong>Editar na prévia</strong> para corrigir enunciado, alternativas ou padrão de
                resposta antes de criar a prova.
              </p>
            </div>
            {preview.warnings.map((warning) => (
              <p key={warning} className="text-alert text-sm">
                {warning}
              </p>
            ))}
            <ol className="flex flex-col gap-2 text-sm">
              {preview.rows.map((row, index) => {
                const question = preview.questions[index];
                const isExpanded = Boolean(expandedLabels[row.label]);
                return (
                  <li
                    key={row.label}
                    className={`flex flex-col gap-2 rounded-lg border p-3 ${
                      row.warnings.length > 0
                        ? "border-alert/40 bg-alert/10"
                        : "border-zinc-200 dark:border-zinc-800"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <strong>{row.label}</strong>
                        <span className="text-zinc-600 dark:text-zinc-400">
                          {row.type === "OBJECTIVE" ? "Objetiva" : "Discursiva"}
                          {row.type === "OBJECTIVE"
                            ? row.anulada
                              ? " · anulada"
                              : row.correct
                                ? ` · correta ${row.correct}`
                                : " · sem correta"
                            : ` · ${row.standards} ${row.standards === 1 ? "item" : "itens"} de padrão`}
                        </span>
                        {!isExpanded ? (
                          <span className="min-w-0 truncate text-zinc-500">{row.excerpt}</span>
                        ) : null}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {question && question.type === "OBJECTIVE" ? (
                          <div
                            role="group"
                            aria-label={`Gabarito da questão ${row.label}`}
                            className="flex flex-wrap items-center gap-1"
                          >
                            {LETTERS.map((letter) => {
                              const isSelected = !row.anulada && row.correct === letter;
                              return (
                                <button
                                  key={letter}
                                  type="button"
                                  onClick={() => selectCorrectLetter(row.label, letter)}
                                  aria-pressed={isSelected}
                                  title={`Marcar alternativa ${letter} como correta na questão ${row.label}`}
                                  className={`min-h-8 min-w-8 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                                    isSelected
                                      ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-zinc-950"
                                      : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                  }`}
                                >
                                  {isSelected ? `✓ ${letter}` : letter}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => toggleAnulada(row.label)}
                              aria-pressed={row.anulada}
                              className={`min-h-8 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                                row.anulada
                                  ? "border-amber-600 bg-amber-600 text-white"
                                  : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                              }`}
                            >
                              Anulada
                            </button>
                          </div>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => toggleExpanded(row.label)}
                          aria-expanded={isExpanded}
                          className={buttonSmallSecondary}
                        >
                          {isExpanded ? "Fechar edição" : "Editar na prévia"}
                        </button>
                      </div>
                    </div>

                    {row.warnings.map((warning) => (
                      <span key={warning} className="text-alert text-xs font-medium">
                        {warning}
                      </span>
                    ))}

                    {isExpanded && question ? (
                      <div className="mt-2 flex flex-col gap-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-semibold">Área</span>
                            <select
                              value={question.area}
                              onChange={(event) =>
                                updateQuestion(row.label, (q) => ({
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
                              onChange={(event) => {
                                const nextStatus = event.target.value as "VALID" | "ANULADA";
                                updateQuestion(row.label, (q) => ({
                                  ...q,
                                  status: nextStatus,
                                  options:
                                    nextStatus === "ANULADA"
                                      ? q.options.map((opt) => ({ ...opt, isCorrect: false }))
                                      : q.options,
                                }));
                              }}
                              className={FIELD}
                            >
                              <option value="VALID">Válida</option>
                              <option value="ANULADA">Anulada pelo INEP</option>
                            </select>
                          </label>
                        </div>

                        <label className="flex flex-col gap-1 text-xs">
                          <span className="font-semibold">Enunciado da questão {row.label}</span>
                          <textarea
                            rows={6}
                            value={question.statementMd}
                            onChange={(event) =>
                              updateQuestion(row.label, (q) => ({
                                ...q,
                                statementMd: event.target.value,
                              }))
                            }
                            className={`${FIELD} font-mono text-xs leading-relaxed`}
                          />
                        </label>

                        {question.type === "OBJECTIVE" ? (
                          <div className="flex flex-col gap-2">
                            <span className="text-xs font-semibold">
                              Alternativas (clique na letra para sinalizar a resposta correta)
                            </span>
                            {question.options.map((opt) => (
                              <div
                                key={opt.letter}
                                className={`flex items-start gap-2 rounded-lg border p-2 ${
                                  opt.isCorrect
                                    ? "border-emerald-600 bg-emerald-50/60 dark:border-emerald-500 dark:bg-emerald-950/30"
                                    : "border-zinc-200 dark:border-zinc-800"
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => selectCorrectLetter(row.label, opt.letter)}
                                  aria-pressed={opt.isCorrect}
                                  className={`min-h-9 min-w-20 shrink-0 rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                                    opt.isCorrect
                                      ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-zinc-950"
                                      : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                                  }`}
                                >
                                  {opt.isCorrect
                                    ? `✓ ${opt.letter} (Certa)`
                                    : `Marcar ${opt.letter}`}
                                </button>
                                <textarea
                                  rows={2}
                                  value={opt.textMd}
                                  onChange={(event) =>
                                    updateOptionText(row.label, opt.letter, event.target.value)
                                  }
                                  aria-label={`Texto da alternativa ${opt.letter} da questão ${row.label}`}
                                  className={`${FIELD} w-full text-xs`}
                                />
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
                                  updateQuestion(row.label, (q) => ({
                                    ...q,
                                    valuePoints: raw === "" ? null : Number(raw),
                                  }));
                                }}
                                className={FIELD}
                              />
                            </label>
                            <div className="flex flex-col gap-2">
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
                                          updateStandardItem(row.label, stdIndex, {
                                            subItem:
                                              event.target.value.trim().toLowerCase() || null,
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
                                          updateStandardItem(row.label, stdIndex, {
                                            maxScore: raw === "" ? null : Number(raw),
                                          });
                                        }}
                                        className={`${FIELD} w-24`}
                                      />
                                    </label>
                                    {question.standards.length > 1 ? (
                                      <button
                                        type="button"
                                        onClick={() => removeStandardItem(row.label, stdIndex)}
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
                                      updateStandardItem(row.label, stdIndex, {
                                        criteriaMd: event.target.value,
                                      })
                                    }
                                    aria-label={`Critério do item ${stdIndex + 1} da questão ${row.label}`}
                                    className={`${FIELD} font-mono text-xs leading-relaxed`}
                                  />
                                </div>
                              ))}
                              <button
                                type="button"
                                onClick={() => addStandardItem(row.label)}
                                className={`${buttonSmallSecondary} self-start`}
                              >
                                Adicionar subitem
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Tudo entra como rascunho com as edições e respostas corretas marcadas acima. Figuras
              são adicionadas depois, no editor de cada questão, antes de publicar.
            </p>
          </section>
        ) : null}
      </div>
    </form>
  );
}
