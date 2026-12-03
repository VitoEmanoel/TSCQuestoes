import { revalidatePath } from "next/cache";
import { createExamFromImport, type ImportImage } from "@/lib/admin-import";
import { isSameOriginRequest, readLimited } from "@/lib/admin-request";
import { isAdmin } from "@/lib/dal";
import { parseEditedImportQuestions } from "@/lib/exam-import";
import {
  deleteUpload,
  detectImage,
  MAX_CAPTION_LENGTH,
  MAX_IMAGES_PER_TARGET,
  MAX_UPLOAD_BYTES,
  storeUpload,
} from "@/lib/uploads";

// Cria a prova (rascunho) com as questões revisadas e as figuras recortadas do PDF.
const MAX_IMAGES = 200;
const MAX_QUESTIONS_JSON = 2 * 1024 * 1024;
const MAX_BODY = MAX_QUESTIONS_JSON + MAX_IMAGES * MAX_UPLOAD_BYTES;
const IMAGE_ID = /^[a-z0-9-]{1,40}$/;

type ManifestItem = { id: string; label: string; target: string; caption: string };

function parseManifest(raw: unknown): ManifestItem[] | null {
  if (typeof raw !== "string") {
    return raw === null ? [] : null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_IMAGES) {
    return null;
  }
  const items: ManifestItem[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null) {
      return null;
    }
    const { id, label, target, caption } = entry as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      !IMAGE_ID.test(id) ||
      typeof label !== "string" ||
      typeof target !== "string" ||
      (caption !== undefined && typeof caption !== "string")
    ) {
      return null;
    }
    items.push({ id, label, target, caption: (caption ?? "").trim() });
  }
  return items;
}

function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  if (!(await isAdmin())) {
    return new Response("Não encontrado", { status: 404 });
  }
  if (!isSameOriginRequest(request)) {
    return fail("Origem da requisição inválida.", 403);
  }
  const body = await readLimited(request, MAX_BODY);
  if (!body) {
    return fail("O envio ficou grande demais. Remova algumas imagens.", 413);
  }
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return fail("Não foi possível ler o envio.");
  }

  const year = Number(form.get("ano"));
  const courseRaw = form.get("curso");
  const course = typeof courseRaw === "string" ? courseRaw.trim() : "";
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return fail("Informe o ano da prova (entre 2000 e 2100).");
  }
  if (course.length < 3 || course.length > 150) {
    return fail("Informe o nome do curso (de 3 a 150 caracteres).");
  }
  const questionsRaw = form.get("questoes");
  if (typeof questionsRaw !== "string" || questionsRaw.length > MAX_QUESTIONS_JSON) {
    return fail("Questões inválidas.");
  }
  const questions = parseEditedImportQuestions(questionsRaw);
  if (typeof questions === "string") {
    return fail(questions);
  }
  const manifest = parseManifest(form.get("imagens"));
  if (!manifest) {
    return fail("Lista de imagens inválida.");
  }

  // confere tudo antes de gravar qualquer arquivo
  const byLabel = new Map(questions.map((question) => [question.label, question]));
  const perTarget = new Map<string, number>();
  const checked: {
    item: ManifestItem;
    bytes: Buffer;
    info: NonNullable<ReturnType<typeof detectImage>>;
  }[] = [];
  for (const item of manifest) {
    const question = byLabel.get(item.label);
    if (!question) {
      return fail(`Imagem ligada a uma questão que não existe (${item.label}).`);
    }
    const validTarget =
      item.target === "statement" ||
      (question.type === "OBJECTIVE" &&
        question.options.some((option) => option.letter === item.target));
    if (!validTarget) {
      return fail(`Imagem da questão ${item.label} ligada a uma alternativa que não existe.`);
    }
    const key = `${item.label}:${item.target}`;
    const count = (perTarget.get(key) ?? 0) + 1;
    if (count > MAX_IMAGES_PER_TARGET) {
      return fail(
        `A questão ${item.label} tem imagens demais num mesmo lugar (até ${MAX_IMAGES_PER_TARGET}).`,
      );
    }
    perTarget.set(key, count);
    if (item.caption.length > MAX_CAPTION_LENGTH) {
      return fail(`Legenda grande demais na questão ${item.label}.`);
    }
    const file = form.get(`arquivo-${item.id}`);
    if (!(file instanceof File) || file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return fail(`Imagem da questão ${item.label} faltando ou maior que 2 MB.`);
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const info = detectImage(bytes);
    if (!info) {
      return fail(`Imagem da questão ${item.label} não é PNG ou JPEG válido.`);
    }
    checked.push({ item, bytes, info });
  }

  const stored: ImportImage[] = [];
  try {
    for (const { item, bytes, info } of checked) {
      const filePath = await storeUpload(bytes, info);
      stored.push({
        label: item.label,
        target: item.target,
        filePath,
        caption: item.caption || null,
      });
    }
    const outcome = await createExamFromImport({ year, course, questions, images: stored });
    if (outcome.status === "exists") {
      await Promise.all(stored.map((image) => deleteUpload(image.filePath)));
      return fail(
        `Já existe uma prova de ${year} para este curso. Edite as questões dela pelo painel ou exclua-a antes (só é possível se nada estiver publicado).`,
        409,
      );
    }
    revalidatePath("/admin", "layout");
    return Response.json({ examId: outcome.examId });
  } catch {
    await Promise.all(stored.map((image) => deleteUpload(image.filePath)));
    return fail("Não foi possível criar a prova.", 500);
  }
}
