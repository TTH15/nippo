import { faAmazon } from "@fortawesome/free-brands-svg-icons";
import { faCat, faTruck } from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";

/** キャリアのアイコン（ヤマト=ネコ / Amazon=Amazonロゴ / その他=トラック） */
export function carrierIcon(code: string | null): IconDefinition {
  if (code === "YAMATO") return faCat;
  if (code === "AMAZON") return faAmazon;
  return faTruck;
}
