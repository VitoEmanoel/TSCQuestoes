"use client";

import { RichText } from "@/components/rich-text";
import type { ResolvedAsset } from "@/lib/assets";
import type { ImportedQuestion } from "@/lib/exam-import";

export type PreviewImage = { url: string; width: number; height: number; caption: string };

function asAssets(images: PreviewImage[]): ResolvedAsset[] {
  return images.map((image) => ({
    src: image.url,
    width: image.width,
    height: image.height,
    caption: image.caption || null,
    uploaded: true,
  }));
}

/** A questão como o aluno vai ver, com as figuras já no lugar e a correta destacada. */
export function QuestionPreview({
  question,
  statementImages,
  optionImages,
  showAnswer,
}: {
  question: ImportedQuestion;
  statementImages: PreviewImage[];
  optionImages: Record<string, PreviewImage[]>;
  showAnswer: boolean;
}) {
  const label = question.label.startsWith("D")
    ? `Questão discursiva ${question.label.slice(1)}`
    : `Questão ${question.label}`;
  return (
    <article className="flex flex-col gap-4 text-[15px] text-zinc-900 dark:text-zinc-100">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-md border border-zinc-200 px-1.5 py-0.5 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
            {question.area === "FORMACAO_GERAL" ? "Formação Geral" : "Componente Específico"}
          </span>
          <span className="rounded-md border border-zinc-200 px-1.5 py-0.5 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
            {question.type === "OBJECTIVE" ? "Objetiva" : "Discursiva"}
          </span>
        </div>
        <h3 className="text-xl font-semibold">{label}</h3>
        {question.status === "ANULADA" ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Questão anulada pelo INEP.
          </p>
        ) : null}
      </header>

      <RichText source={question.statementMd} assets={asAssets(statementImages)} />
      {question.type === "DISCURSIVE" && question.valuePoints !== null ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Valor total: {String(question.valuePoints).replace(".", ",")} pontos
        </p>
      ) : null}

      {question.type === "OBJECTIVE" ? (
        <ol className="flex flex-col gap-2">
          {question.options.map((option) => {
            const correct = showAnswer && option.isCorrect;
            return (
              <li
                key={option.letter}
                className={`flex gap-3 rounded-lg border p-3 ${
                  correct
                    ? "border-emerald-500 bg-emerald-50 dark:border-emerald-600 dark:bg-emerald-950/40"
                    : "border-zinc-200 dark:border-zinc-800"
                }`}
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                  {option.letter}
                </span>
                <div className="min-w-0 flex-1">
                  <RichText
                    source={option.textMd}
                    assets={asAssets(optionImages[option.letter] ?? [])}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      {question.type === "DISCURSIVE" ? (
        // como a caixa de resposta aparece para o aluno; aqui é só a imagem dela, nada é enviado
        <div className="flex flex-col gap-2" aria-label="Caixa de resposta do aluno (exemplo)">
          <span className="font-medium">Sua resposta</span>
          <textarea
            rows={5}
            disabled
            placeholder="O aluno escreve a resposta aqui (até 5.000 caracteres)."
            className="resize-none rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <span className="bg-accent text-accent-contrast inline-flex min-h-9 items-center self-start rounded-lg px-4 text-sm font-medium opacity-60">
            Enviar resposta e ver o padrão
          </span>
          <span className="text-xs text-zinc-500">
            Exemplo: o aluno responde na página da questão ou no simulado. Depois de enviar, vê o
            padrão de resposta e dá a própria nota.
          </span>
        </div>
      ) : null}

      {question.type === "DISCURSIVE" && showAnswer ? (
        <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <h4 className="font-semibold">Padrão de resposta</h4>
          {question.standards.map((standard, index) => (
            <div key={index} className="text-sm">
              {standard.subItem ? <strong>{standard.subItem}) </strong> : null}
              {standard.criteriaMd ? (
                <RichText source={standard.criteriaMd} />
              ) : (
                <span className="text-alert">Sem padrão de resposta.</span>
              )}
            </div>
          ))}
        </section>
      ) : null}
    </article>
  );
}
