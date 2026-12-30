type Choices<T> = { readonly [K in keyof T]?: readonly unknown[] };

/** 送られた項目だけを列に直す。古い画面から保存しても、ない項目は今の設定のまま残す。不正なら null。 */
export function settingColumns<T extends object>(names: Record<keyof T, string>, choices: Choices<T>, input: Partial<T>): Record<string, unknown> | null {
  const columns: Record<string, unknown> = {};
  for (const key of Object.keys(names) as (keyof T)[]) {
    const value = input[key];
    if (value === undefined) continue;
    const allowed = choices[key];
    if (allowed ? !allowed.includes(value) : typeof value !== "boolean") return null;
    columns[names[key]] = value;
  }
  return columns;
}

/** 設定が未作成・列が未追加なら既定値を使う。 */
export function settingsFromRow<T extends object>(names: Record<keyof T, string>, defaults: T, row: Record<string, unknown> | null): T {
  return Object.fromEntries((Object.keys(names) as (keyof T)[]).map(key => [key, row?.[names[key]] ?? defaults[key]])) as T;
}
