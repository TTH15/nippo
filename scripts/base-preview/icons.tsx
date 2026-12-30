import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import * as fa from "@fortawesome/free-solid-svg-icons";
// 使っている名前が無ければ黙って別の形にせず、その場で落とす
export function FontAwesome6({ name, size, color }: { name: string; size: number; color: string }) {
  const icon = (fa as any)[`fa${name.split("-").map(w => w[0].toUpperCase() + w.slice(1)).join("")}`];
  if (!icon) throw new Error(`Unknown icon: ${name}`);
  return <FontAwesomeIcon icon={icon} style={{ width: size, height: size, color, flexShrink: 0 }} />;
}
