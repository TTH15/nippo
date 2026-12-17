// ルールの文。人・コース・区分・車両は [山田](driver:ID) の形で書き、画面ではチップやナンバープレートに置き換える。
export type RuleTextPart = { type: "text"; text: string } | { type: "driver" | "course" | "group" | "vehicle"; text: string; id: string };

const MENTION = /\[([^[\]]{1,80})\]\((driver|course|group|vehicle):([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\)/gi;

export function parseRuleText(body: string): RuleTextPart[] {
  const parts: RuleTextPart[] = [];
  let end = 0;
  for (const match of body.matchAll(MENTION)) {
    if (match.index > end) parts.push({ type: "text", text: body.slice(end, match.index) });
    parts.push({ type: match[2].toLowerCase() as "driver" | "course" | "group" | "vehicle", text: match[1], id: match[3].toLowerCase() });
    end = match.index + match[0].length;
  }
  if (end < body.length) parts.push({ type: "text", text: body.slice(end) });
  return parts;
}
export const plainRuleText = (body: string) => parseRuleText(body).map(part => part.text).join("");
