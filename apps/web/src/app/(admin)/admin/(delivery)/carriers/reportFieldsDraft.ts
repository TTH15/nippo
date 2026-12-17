export type InputType = "INT" | "TEXT" | "TIME" | "BOOL";

export type DraftField = { key: string; id?: string; label: string; inputType: InputType; groupLabel: string; isBillable: boolean; required: boolean };
export type DraftUnit = { key: string; id?: string; name: string; fields: DraftField[] };

type Request = <T>(path: string, init: { method: string; body?: string }) => Promise<T>;

/** 「＋」で足したまま何も書いていない行・種類は、無かったことにする。 */
export function dropBlanks(units: DraftUnit[]): DraftUnit[] {
  return units
    .map(unit => ({
      ...unit, name: unit.name.trim(),
      fields: unit.fields.map(field => ({ ...field, label: field.label.trim(), groupLabel: field.groupLabel.trim() })).filter(field => field.id || field.label || field.groupLabel),
    }))
    .filter(unit => unit.id || unit.name || unit.fields.length);
}

export const hasMissingName = (units: DraftUnit[]) => units.some(unit => !unit.name || unit.fields.some(field => !field.label));

/** 保存で消える、登録済みの種類と項目の名前。 */
export function removedNames(saved: DraftUnit[], draft: DraftUnit[]): string[] {
  return saved.flatMap(unit => {
    const next = draft.find(item => item.key === unit.key);
    return next ? unit.fields.filter(field => !next.fields.some(item => item.key === field.key)).map(field => field.label) : [unit.name];
  });
}

const sameField = (a: DraftField, b: DraftField) =>
  a.label === b.label && a.inputType === b.inputType && a.groupLabel === b.groupLabel && a.isBillable === b.isBillable && a.required === b.required;

/**
 * 変わったところだけを順に保存する。1件終わるたびに onProgress で保存済みの状態を渡すので、
 * 途中で失敗しても、やり直しは残りだけになる（追加が二重にならない）。
 */
export async function saveReportFields({ carrierId, saved, draft, request, onProgress }: {
  carrierId: string; saved: DraftUnit[]; draft: DraftUnit[]; request: Request; onProgress: (saved: DraftUnit[], draft: DraftUnit[]) => void;
}) {
  const json = (method: string, body: object) => ({ method, body: JSON.stringify(body) });
  const step = (nextSaved: DraftUnit[], nextDraft = draft) => { saved = nextSaved; draft = nextDraft; onProgress(saved, draft); };
  const inUnit = (list: DraftUnit[], key: string, change: (unit: DraftUnit) => DraftUnit) => list.map(unit => unit.key === key ? change(unit) : unit);

  // 断られることがある削除を先に済ませる
  for (const unit of saved) {
    const next = draft.find(item => item.key === unit.key);
    if (!next) {
      await request(`/api/admin/units/${unit.id}`, { method: "DELETE" });
      step(saved.filter(item => item.key !== unit.key));
      continue;
    }
    for (const field of unit.fields) {
      if (next.fields.some(item => item.key === field.key)) continue;
      await request(`/api/admin/unit-fields/${field.id}`, { method: "DELETE" });
      step(inUnit(saved, unit.key, item => ({ ...item, fields: item.fields.filter(own => own.key !== field.key) })));
    }
  }

  for (const unit of draft) {
    const before = saved.find(item => item.key === unit.key);
    let unitId = unit.id;
    if (!unitId) {
      const created = await request<{ unit: { id: string } }>("/api/admin/units", json("POST", { carrier_id: carrierId, name: unit.name, billing_type: "PER_PIECE" }));
      const id = created.unit.id;
      unitId = id;
      step([...saved, { ...unit, id, fields: [] }], inUnit(draft, unit.key, item => ({ ...item, id })));
    } else if (before && before.name !== unit.name) {
      await request(`/api/admin/units/${unitId}`, json("PATCH", { name: unit.name }));
      step(inUnit(saved, unit.key, item => ({ ...item, name: unit.name })));
    }
    for (const field of unit.fields) {
      const old = before?.fields.find(item => item.key === field.key);
      if (old && sameField(old, field)) continue;
      const body = { label: field.label, input_type: field.inputType, group_label: field.groupLabel || null, is_billable: field.isBillable, required: field.required };
      if (field.id) {
        await request(`/api/admin/unit-fields/${field.id}`, json("PATCH", body));
        step(inUnit(saved, unit.key, item => ({ ...item, fields: item.fields.map(own => own.key === field.key ? field : own) })));
      } else {
        const { field: { id } } = await request<{ field: { id: string } }>("/api/admin/unit-fields", json("POST", { ...body, unit_id: unitId }));
        const created = { ...field, id };
        step(inUnit(saved, unit.key, item => ({ ...item, fields: [...item.fields, created] })),
          inUnit(draft, unit.key, item => ({ ...item, fields: item.fields.map(own => own.key === field.key ? created : own) })));
      }
    }
  }
}
