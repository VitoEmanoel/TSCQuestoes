import { type NextRequest, NextResponse } from "next/server";
import { buildContentSecurityPolicy, isHttps } from "@/lib/security-headers";

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = buildContentSecurityPolicy(
    nonce,
    process.env.NODE_ENV === "development",
    isHttps(),
  );

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: [
    {
      // as rotas de envio do painel (PDF e criação da prova com imagens) ficam de fora: devolvem só JSON
      // e o proxy guardaria em memória (e cortaria acima de 10 MB) o corpo do envio
      source:
        "/((?!api|_next/static|_next/image|assets|imagens/|favicon.ico|admin/provas/pdf$|admin/provas/importar$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
