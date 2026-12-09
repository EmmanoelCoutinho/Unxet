// Leitura dos arquivos da importação de contatos, no navegador: planilha
// (.csv, .xlsx) e agenda do celular (.vcf). As regras de telefone e de
// repetidos ficam no servidor (supabase/functions/_shared/contactImport.ts).

export type ImportField = "name" | "phone" | "email";

export type ImportRowInput = { name: string; phone: string; email: string };

/** Tabela lida de planilha: cabeçalho (se tiver) + linhas. */
export type ImportTable = { headers: string[]; rows: string[][]; hasHeader: boolean };

export type ColumnMapping = Record<ImportField, number | null>;

export type ParsedImportFile =
  | { kind: "table"; table: ImportTable }
  | { kind: "contacts"; rows: ImportRowInput[] };

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

// -----------------------------------------------------------------------------
// CSV
// -----------------------------------------------------------------------------

/** Separador mais provável: ; (Excel em português), vírgula ou tab. */
const detectDelimiter = (text: string) => {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) ?? "";
  const counts = [";", ",", "\t"].map((d) => [d, firstLine.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
};

export const parseCsv = (input: string): string[][] => {
  const text = stripBom(input);
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
};

// -----------------------------------------------------------------------------
// vCard (.vcf) — exportado pela agenda do Android, do iPhone e do Google
// -----------------------------------------------------------------------------

const decodeQuotedPrintable = (value: string) => {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "=" && /^[0-9A-F]{2}$/i.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...encoder.encode(value[i]));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
};

const unescapeVcf = (value: string) =>
  value.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

export const parseVcf = (input: string): ImportRowInput[] => {
  const text = stripBom(input)
    // Quoted-printable quebra a linha com "=" no fim
    .replace(/=\r?\n/g, "")
    // Linha que continua na próxima começa com espaço
    .replace(/\r?\n[ \t]/g, "");
  const rows: ImportRowInput[] = [];
  for (const card of text.split(/BEGIN:VCARD/i).slice(1)) {
    const body = card.split(/END:VCARD/i)[0];
    let fullName = "";
    let structuredName = "";
    let email = "";
    const phones: string[] = [];
    for (const line of body.split(/\r?\n/)) {
      const sep = line.indexOf(":");
      if (sep < 0) continue;
      const meta = line.slice(0, sep);
      const key = meta.split(";")[0].replace(/^item\d+\./i, "").toUpperCase();
      let value = line.slice(sep + 1);
      if (/ENCODING=QUOTED-PRINTABLE/i.test(meta)) value = decodeQuotedPrintable(value);
      if (key === "FN") fullName = unescapeVcf(value);
      else if (key === "N") {
        const [last, first, middle] = value.split(";").map(unescapeVcf);
        structuredName = [first, middle, last].filter(Boolean).join(" ");
      } else if (key === "TEL") phones.push(value.replace(/^tel:/i, "").trim());
      else if (key === "EMAIL" && !email) email = value.trim();
    }
    const name = fullName || structuredName;
    // Contato com celular e fixo vira uma linha por número; o servidor
    // descarta os repetidos
    for (const phone of phones) if (phone) rows.push({ name, phone, email });
  }
  return rows;
};

// -----------------------------------------------------------------------------
// Excel (.xlsx): é um .zip com XML. Lê só a primeira planilha.
// -----------------------------------------------------------------------------

type ZipEntry = { name: string; method: number; compressedSize: number; offset: number };

const readZipEntries = (view: DataView): ZipEntry[] => {
  // Fim do diretório central: assinatura 0x06054b50 nos últimos bytes
  let end = -1;
  for (let i = view.byteLength - 22; i >= Math.max(0, view.byteLength - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("zip");
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error("zip");
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const offset = view.getUint32(pos + 42, true);
    const name = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + pos + 46, nameLength));
    entries.push({ name, method, compressedSize, offset });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

const readZipText = async (view: DataView, entry: ZipEntry) => {
  const nameLength = view.getUint16(entry.offset + 26, true);
  const extraLength = view.getUint16(entry.offset + 28, true);
  const start = entry.offset + 30 + nameLength + extraLength;
  const data = new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset + start, entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new Error("zip");
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
};

/** "C12" -> 2 (coluna, começando em 0). */
const columnIndex = (ref: string) => {
  const letters = ref.replace(/\d+$/, "").toUpperCase();
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
};

/** Número grande que o Excel guardou como 5.5919800000E+12 vira dígitos. */
const numericCellText = (value: string) => {
  if (!/e/i.test(value)) return value;
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(0) : value;
};

export const parseXlsx = async (buffer: ArrayBuffer): Promise<string[][]> => {
  const view = new DataView(buffer);
  const entries = readZipEntries(view);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ""), e]));
  const parser = new DOMParser();
  const xml = async (name: string) => {
    const entry = byName.get(name);
    return entry ? parser.parseFromString(await readZipText(view, entry), "application/xml") : null;
  };

  // Primeira planilha pela ordem do workbook (sheet1.xml nem sempre é ela)
  let sheetPath = "xl/worksheets/sheet1.xml";
  const workbook = await xml("xl/workbook.xml");
  const rels = await xml("xl/_rels/workbook.xml.rels");
  const firstSheet = workbook?.getElementsByTagName("sheet")[0];
  const relId =
    firstSheet?.getAttribute("r:id") ??
    firstSheet?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  if (relId && rels) {
    const rel = Array.from(rels.getElementsByTagName("Relationship")).find((r) => r.getAttribute("Id") === relId);
    const target = rel?.getAttribute("Target");
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }

  const shared: string[] = [];
  const sharedXml = await xml("xl/sharedStrings.xml");
  for (const si of Array.from(sharedXml?.getElementsByTagName("si") ?? [])) {
    shared.push(Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join(""));
  }

  const sheet = await xml(sheetPath);
  if (!sheet) throw new Error("sheet");
  const rows: string[][] = [];
  for (const rowEl of Array.from(sheet.getElementsByTagName("row"))) {
    const row: string[] = [];
    for (const cell of Array.from(rowEl.getElementsByTagName("c"))) {
      const ref = cell.getAttribute("r");
      const index = ref ? columnIndex(ref) : row.length;
      const type = cell.getAttribute("t");
      const raw = cell.getElementsByTagName("v")[0]?.textContent ?? "";
      let value = raw;
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") {
        value = Array.from(cell.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("");
      } else if (!type || type === "n") value = numericCellText(raw);
      row[index] = value.trim();
    }
    rows.push(Array.from(row, (c) => c ?? ""));
  }
  return rows.filter((r) => r.some(Boolean));
};

// -----------------------------------------------------------------------------
// Colunas
// -----------------------------------------------------------------------------

const normalizeHeader = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const HEADER_PATTERNS: Record<ImportField, RegExp> = {
  phone: /(telefone|celular|whats|fone|phone|mobile|\btel\b|numero)/,
  email: /e-?mail/,
  name: /(nome|name|cliente|contato)/,
};

const looksLikePhone = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 && !/[a-z@]/i.test(value);
};

/** Separa o cabeçalho (se tiver). */
export const buildTable = (cells: string[][]): ImportTable => {
  const width = Math.max(0, ...cells.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? "");
  const first = pad(cells[0] ?? []);
  const hasHeader = first.some((c) => {
    const h = normalizeHeader(c);
    return Object.values(HEADER_PATTERNS).some((re) => re.test(h)) && !looksLikePhone(c);
  });
  const body = (hasHeader ? cells.slice(1) : cells).map(pad);
  const headers = first.map((h, i) => (hasHeader && h ? h : `Coluna ${i + 1}`));
  return { headers, rows: body, hasHeader };
};

/** Adivinha as colunas de nome, telefone e e-mail (pelo cabeçalho e pelo conteúdo). */
export const guessMapping = (table: ImportTable): ColumnMapping => {
  const mapping: ColumnMapping = { name: null, phone: null, email: null };
  const taken = () => Object.values(mapping);
  if (table.hasHeader) {
    const headers = table.headers.map(normalizeHeader);
    for (const field of ["email", "phone", "name"] as ImportField[]) {
      const index = headers.findIndex((h, i) => HEADER_PATTERNS[field].test(h) && !taken().includes(i));
      if (index >= 0) mapping[field] = index;
    }
  }
  const sample = table.rows.slice(0, 50);
  const best = (test: (v: string) => boolean) => {
    let index: number | null = null;
    let top = 0;
    table.headers.forEach((_, i) => {
      if (taken().includes(i)) return;
      const score = sample.filter((r) => r[i] && test(r[i])).length;
      if (score > top) {
        top = score;
        index = i;
      }
    });
    return index;
  };
  if (mapping.phone === null) mapping.phone = best(looksLikePhone);
  if (mapping.email === null) mapping.email = best((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
  if (mapping.name === null) mapping.name = best((v) => /\p{L}/u.test(v) && !v.includes("@"));
  return mapping;
};

export const tableToRows = (table: ImportTable, mapping: ColumnMapping): ImportRowInput[] => {
  const cell = (row: string[], index: number | null) => (index === null ? "" : (row[index] ?? "").trim());
  return table.rows
    .map((row) => ({
      name: cell(row, mapping.name),
      phone: cell(row, mapping.phone),
      email: cell(row, mapping.email),
    }))
    .filter((row) => row.name || row.phone || row.email);
};

// -----------------------------------------------------------------------------
// Arquivo
// -----------------------------------------------------------------------------

export class ImportFileError extends Error {}

/** Lê como UTF-8; com caractere inválido, tenta Windows-1252 (CSV do Excel). */
const readText = async (file: File) => {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
};

export const parseImportFile = async (file: File): Promise<ParsedImportFile> => {
  if (file.size > MAX_FILE_BYTES) throw new ImportFileError("O arquivo passa de 10 MB.");
  const name = file.name.toLowerCase();
  if (name.endsWith(".vcf") || name.endsWith(".vcard")) {
    const rows = parseVcf(await readText(file));
    if (!rows.length) throw new ImportFileError("Não achamos contatos com telefone neste arquivo.");
    return { kind: "contacts", rows };
  }
  if (name.endsWith(".xls")) {
    throw new ImportFileError("Formato .xls antigo. No Excel, salve como .xlsx ou .csv e envie de novo.");
  }
  let cells: string[][];
  if (name.endsWith(".xlsx")) {
    try {
      cells = await parseXlsx(await file.arrayBuffer());
    } catch {
      throw new ImportFileError("Não conseguimos ler esta planilha. Salve como .csv e tente de novo.");
    }
  } else if (name.endsWith(".csv") || name.endsWith(".txt")) {
    cells = parseCsv(await readText(file));
  } else {
    throw new ImportFileError("Envie um arquivo .csv, .xlsx ou .vcf.");
  }
  if (!cells.length) throw new ImportFileError("A planilha está vazia.");
  return { kind: "table", table: buildTable(cells) };
};
