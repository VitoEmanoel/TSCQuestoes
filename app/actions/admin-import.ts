"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createExamFromImport, deleteDraftExam } from "@/lib/admin-import";
import { isAdmin } from "@/lib/dal";
import { formText } from "@/lib/form-input";
import {
  buildImportPreview,
  IMPORT_LIMITS,
  type ImportPreview,
  type ImportPreviewRow,
  parseEditedImportQuestions,
  parseExamText,
} from "@/lib/exam-import";

const ID = /^[a-z0-9]{10,40}$/;

export type { ImportPreview, ImportPreviewRow };

export type ImportState = {
  error?: string;
  preview?: ImportPreview;
};

export async function importExamAction(
  _state: ImportState,
  formData: FormData,
): Promise<ImportState> {
  if (!(await isAdmin())) {
    return { error: "Acesso negado." };
  }
  const step = formText(formData, "etapa");
  const year = Number(formText(formData, "ano"));
  const course = formText(formData, "curso").trim();
  const prova = formText(formData, "prova");
  const gabarito = formText(formData, "gabarito");
  const padrao = formText(formData, "padrao");
  const editedJson = formText(formData, "questoesEditadas").trim();
  if (step !== "analisar" && step !== "criar") {
    return { error: "Pedido inválido." };
  }
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return { error: "Informe o ano da prova (entre 2000 e 2100)." };
  }
  if (course.length < 3 || course.length > 150) {
    return { error: "Informe o nome do curso (de 3 a 150 caracteres)." };
  }
  if (prova.trim().length === 0) {
    return { error: "Cole o texto da prova." };
  }
  if (
    prova.length > IMPORT_LIMITS.prova ||
    gabarito.length > IMPORT_LIMITS.gabarito ||
    padrao.length > IMPORT_LIMITS.padrao
  ) {
    return {
      error: `Texto grande demais (prova até ${IMPORT_LIMITS.prova.toLocaleString("pt-BR")} caracteres, gabarito até ${IMPORT_LIMITS.gabarito.toLocaleString("pt-BR")}, padrão até ${IMPORT_LIMITS.padrao.toLocaleString("pt-BR")}).`,
    };
  }
  const result = parseExamText({ prova, gabarito, padrao });
  if (result.questions.length === 0) {
    return { error: result.warnings.join(" ") || "Nenhuma questão encontrada." };
  }
  if (step === "analisar") {
    return {
      preview: buildImportPreview(result),
    };
  }
  let questionsToCreate = result.questions;
  if (editedJson.length > 0) {
    const edited = parseEditedImportQuestions(editedJson);
    if (typeof edited === "string") {
      return { error: edited };
    }
    questionsToCreate = edited;
  }
  const outcome = await createExamFromImport({ year, course, questions: questionsToCreate });
  if (outcome.status === "exists") {
    return {
      error: `Já existe uma prova de ${year} para este curso. Edite as questões dela pelo painel ou exclua-a antes (só é possível se nada estiver publicado).`,
    };
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/provas/${outcome.examId}?importada=1`);
}

export async function deleteExamAction(formData: FormData): Promise<void> {
  if (!(await isAdmin())) {
    return;
  }
  const examId = formText(formData, "examId");
  if (!ID.test(examId) || formText(formData, "confirmacao") !== "sim") {
    redirect(ID.test(examId) ? `/admin/provas/${examId}?erro=confirmacao` : "/admin");
  }
  if (!(await deleteDraftExam(examId))) {
    redirect(`/admin/provas/${examId}?erro=exclusao`);
  }
  revalidatePath("/admin", "layout");
  redirect("/admin?excluida=1");
}
