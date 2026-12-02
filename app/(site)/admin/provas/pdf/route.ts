import { isAdmin } from "@/lib/dal";
import { IMPORT_LIMITS } from "@/lib/exam-import";
import { extractTextFromPdfBuffer, isPdfBuffer, MAX_PDF_BYTES } from "@/lib/pdf-extract";

const MULTIPART_OVERHEAD = 128 * 1024;
const ALLOWED_FIELDS = new Set(["prova", "gabarito", "padrao"] as const);

type FieldKey = "prova" | "gabarito" | "padrao";

function expectedOrigin(request: Request): string {
  const configured = process.env.AUTH_URL;
  return configured ? new URL(configured).origin : new URL(request.url).origin;
}

async function readLimited(request: Request, limit: number): Promise<Buffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > limit || !request.body) {
    return declared > limit ? null : Buffer.alloc(0);
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function POST(request: Request) {
  if (!(await isAdmin())) {
    return new Response("Não encontrado", { status: 404 });
  }
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin !== expectedOrigin(request) || (fetchSite && fetchSite !== "same-origin")) {
    return Response.json({ error: "Origem da requisição inválida." }, { status: 403 });
  }
  const body = await readLimited(request, MAX_PDF_BYTES + MULTIPART_OVERHEAD);
  if (!body) {
    return Response.json(
      { error: "O arquivo PDF é grande demais (limite de 25 MB)." },
      { status: 413 },
    );
  }
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return Response.json({ error: "Não foi possível ler o arquivo enviado." }, { status: 400 });
  }

  const file = form.get("arquivo");
  const fieldRaw = form.get("campo");
  const field: FieldKey =
    typeof fieldRaw === "string" && ALLOWED_FIELDS.has(fieldRaw as FieldKey)
      ? (fieldRaw as FieldKey)
      : "prova";

  if (!(file instanceof File) || file.size === 0) {
    return Response.json({ error: "Selecione um arquivo PDF." }, { status: 400 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!isPdfBuffer(bytes)) {
    return Response.json({ error: "O arquivo selecionado não é um PDF válido." }, { status: 400 });
  }

  try {
    const extracted = await extractTextFromPdfBuffer(bytes);
    if (extracted.trim().length === 0) {
      return Response.json(
        {
          error:
            "Não foi encontrado texto selecionável neste PDF (pode ser um documento digitalizado como imagem).",
        },
        { status: 422 },
      );
    }
    const limit = IMPORT_LIMITS[field];
    const text = extracted.length > limit ? extracted.slice(0, limit) : extracted;
    return Response.json({
      text,
      truncated: extracted.length > limit,
    });
  } catch {
    return Response.json(
      { error: "Não foi possível extrair o texto deste arquivo PDF." },
      { status: 422 },
    );
  }
}
