import Papa from 'papaparse';
import type { RecordData, Field, JsonValue } from './model';
import { safeCell, fieldValue } from './model';

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readSheet(file: File): Promise<Record<string, string>[]> {
  if (file.name.toLowerCase().endsWith('.csv')) {
    const result = Papa.parse<Record<string, string>>(await file.text(), {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
    });
    if (result.errors.length) {
      throw new Error(`CSV inválido: ${result.errors[0]?.message ?? 'Revisá el archivo'}`);
    }
    return result.data;
  }
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    throw new Error('Seleccioná un archivo CSV o Excel (.xlsx).');
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error('El archivo no tiene hojas.');
  const headers: string[] = [];
  sheet.getRow(1).eachCell((cell, n) => {
    headers[n - 1] = String(cell.value ?? '').trim();
  });
  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const r: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (!h) return;
      const cell = row.getCell(i + 1);
      r[h] = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : cell.text;
    });
    if (Object.values(r).some((v) => v.trim())) rows.push(r);
  });
  return rows;
}

export function importPayload(
  row: Record<string, string>,
  fields: Field[],
  mapping: Record<string, string>,
) {
  const payload: Record<string, JsonValue> = {};
  const details: Record<string, JsonValue> = {};
  for (const f of fields) {
    const col = mapping[f.key];
    const raw = (col ? row[col] : '')?.trim() ?? '';
    if (f.required && !raw) {
      throw new Error(`Falta ${f.label}.`);
    }
    if (f.type === 'number' && raw && Number.isNaN(Number(raw.replace(',', '.')))) {
      throw new Error(`${f.label} debe ser un número válido.`);
    }
    if (f.type === 'date' && raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw new Error(`${f.label}: usá formato AAAA-MM-DD.`);
    }
    const v =
      f.type === 'number'
        ? Number(raw.replace(',', '.') || 0)
        : f.type === 'date'
          ? raw || null
          : raw;
    if (f.main) payload[f.key] = v;
    else if (v !== '' && v !== null) details[f.key] = v;
  }
  payload.details = details;
  return payload;
}

export async function exportSheet(
  rows: RecordData[],
  fields: Field[],
  name: string,
  format: 'csv' | 'xlsx',
) {
  const headers = [...fields.map((f) => f.label), 'Estado', 'ID'];
  const values = rows.map((r) => [
    ...fields.map((f) => safeCell(fieldValue(r, f.key))),
    safeCell(r.status),
    r.id,
  ]);
  if (format === 'csv') {
    download(
      `${name}.csv`,
      '\uFEFF' + Papa.unparse({ fields: headers, data: values }),
      'text/csv;charset=utf-8',
    );
    return;
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name);
  sheet.addRow(headers);
  sheet.addRows(values);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 25;
  });
  const data = await book.xlsx.writeBuffer();
  download(
    `${name}.xlsx`,
    new Uint8Array(data),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

export async function exportTemplate(fields: Field[], name: string, format: 'csv' | 'xlsx') {
  const headers = fields.map((f) => f.label);
  const sample = fields.map((f) =>
    f.type === 'date' ? '2026-11-27' : f.type === 'number' ? '0' : f.required ? 'Ejemplo' : '',
  );
  if (format === 'csv') {
    download(
      `plantilla_${name}.csv`,
      '\uFEFF' + Papa.unparse({ fields: headers, data: [sample] }),
      'text/csv;charset=utf-8',
    );
    return;
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(`Plantilla ${name}`);
  sheet.addRow(headers);
  sheet.addRow(sample);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 24;
  });
  const data = await book.xlsx.writeBuffer();
  download(
    `plantilla_${name}.xlsx`,
    new Uint8Array(data),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

export async function buildBackupZip(collections: Record<string, unknown[]>) {
  const { zipSync, strToU8 } = await import('fflate');
  const files: Record<string, Uint8Array> = {
    'respaldo.json': strToU8(
      JSON.stringify(
        {
          app: 'CRM 300 ARGENTINA',
          exported_at: new Date().toISOString(),
          counts: Object.fromEntries(
            Object.entries(collections).map(([k, v]) => [k, v.length]),
          ),
        },
        null,
        2,
      ),
    ),
  };
  for (const [name, list] of Object.entries(collections)) {
    files[`datos/${name}.json`] = strToU8(JSON.stringify(list, null, 2));
  }
  const zipped = zipSync(files, { level: 6 });
  download(
    `respaldo-crm-300-${new Date().toISOString().slice(0, 10)}.zip`,
    new Uint8Array(zipped),
    'application/zip',
  );
}
