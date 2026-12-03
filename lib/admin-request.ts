import "server-only";

/** Origem esperada nas requisições do painel (a do AUTH_URL, senão a do próprio pedido). */
export function expectedOrigin(request: Request): string {
  const configured = process.env.AUTH_URL;
  return configured ? new URL(configured).origin : new URL(request.url).origin;
}

/** true quando o pedido veio de uma página do próprio site. */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === expectedOrigin(request) && (!fetchSite || fetchSite === "same-origin");
}

/** Lê o corpo até `limit` bytes; null quando passa do limite. */
export async function readLimited(request: Request, limit: number): Promise<Buffer | null> {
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
