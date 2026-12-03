import { RichText } from "@/components/rich-text";
import { resolveAssets } from "@/lib/assets";

/** Texto de uma alternativa com as imagens dela (alternativas que são desenhos, como listas ou tabelas). */
export async function OptionContent({
  textMd,
  assets = [],
}: {
  textMd: string;
  assets?: { filePath: string; caption: string | null }[];
}) {
  const resolved = assets.length > 0 ? await resolveAssets(assets) : [];
  return <RichText source={textMd} assets={resolved} />;
}
