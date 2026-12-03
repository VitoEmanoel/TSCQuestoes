import "server-only";
import { Prisma } from "@prisma/client";
import type { ImportedQuestion } from "@/lib/exam-import";
import { prisma } from "@/lib/prisma";
import { deleteUpload } from "@/lib/uploads";

export const DEFAULT_COURSE = "Tecnologia em Análise e Desenvolvimento de Sistemas";

export type CreateExamOutcome = { status: "ok"; examId: string } | { status: "exists" };

/** Imagem já gravada em disco (storeUpload), para ligar a uma questão nova: no enunciado ou numa alternativa. */
export type ImportImage = {
  label: string;
  /** "statement" = enunciado; letra = alternativa */
  target: string;
  filePath: string;
  caption: string | null;
};

export async function createExamFromImport(input: {
  year: number;
  course: string;
  questions: ImportedQuestion[];
  images?: ImportImage[];
}): Promise<CreateExamOutcome> {
  const images = input.images ?? [];
  const formacaoGeral = await prisma.topic.findUnique({
    where: { name: "Formação Geral" },
    select: { id: true },
  });
  try {
    return await prisma.$transaction(
      async (tx) => {
        const exam = await tx.exam.create({
          data: { year: input.year, course: input.course },
          select: { id: true },
        });
        for (const question of input.questions) {
          const created = await tx.question.create({
            data: {
              examId: exam.id,
              originalLabel: question.label,
              order: question.order,
              type: question.type,
              area: question.area,
              status: question.status,
              statementMd: question.statementMd,
              valuePoints: question.valuePoints,
              publishedAt: null,
            },
            select: { id: true },
          });
          if (question.options.length > 0) {
            await tx.option.createMany({
              data: question.options.map((option) => ({ ...option, questionId: created.id })),
            });
          }
          if (question.standards.length > 0) {
            await tx.answerStandard.createMany({
              data: question.standards.map((standard) => ({
                ...standard,
                questionId: created.id,
              })),
            });
          }
          const own = images.filter((image) => image.label === question.label);
          if (own.length > 0) {
            const options = await tx.option.findMany({
              where: { questionId: created.id },
              select: { id: true, letter: true },
            });
            const optionId = new Map(options.map((option) => [option.letter, option.id]));
            const positions = new Map<string, number>();
            for (const image of own) {
              const position = positions.get(image.target) ?? 0;
              positions.set(image.target, position + 1);
              await tx.asset.create({
                data: {
                  questionId: created.id,
                  optionId:
                    image.target === "statement" ? null : (optionId.get(image.target) ?? null),
                  kind: "upload",
                  filePath: image.filePath,
                  caption: image.caption,
                  position,
                },
              });
            }
          }
          if (question.area === "FORMACAO_GERAL" && formacaoGeral) {
            await tx.questionTag.create({
              data: { questionId: created.id, topicId: formacaoGeral.id },
            });
          }
        }
        return { status: "ok", examId: exam.id } as const;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { status: "exists" };
    }
    throw error;
  }
}

export async function examDeletionBlockers(examId: string, db: Prisma.TransactionClient = prisma) {
  const [published, answered, replays] = await Promise.all([
    db.question.count({ where: { examId, publishedAt: { not: null } } }),
    db.attemptItem.count({ where: { question: { examId } } }),
    db.attempt.count({ where: { examId } }),
  ]);
  return { published, answered, replays, total: published + answered + replays };
}

export async function deleteDraftExam(examId: string): Promise<boolean> {
  const files = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Exam" WHERE id = ${examId} FOR UPDATE`;
    if (locked.length === 0) {
      return null;
    }
    if ((await examDeletionBlockers(examId, tx)).total > 0) {
      return null;
    }
    const uploads = await tx.asset.findMany({
      where: { question: { examId }, filePath: { startsWith: "uploads/" } },
      select: { filePath: true },
    });
    await tx.asset.deleteMany({ where: { question: { examId } } });
    await tx.option.deleteMany({ where: { question: { examId } } });
    await tx.answerStandard.deleteMany({ where: { question: { examId } } });
    await tx.questionTag.deleteMany({ where: { question: { examId } } });
    await tx.question.deleteMany({ where: { examId } });
    await tx.exam.delete({ where: { id: examId } });
    return uploads.map((asset) => asset.filePath);
  });
  if (files === null) {
    return false;
  }
  for (const file of files) {
    await deleteUpload(file);
  }
  return true;
}
