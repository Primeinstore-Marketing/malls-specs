'use client';

/**
 * The mall data workbook: how the insights team keeps every mall's data
 * accurate in one go. Download it pre-filled with what the site has, correct
 * it in Excel, upload it; the site shows every change, mall by mall, with
 * checks, and saves the malls you approve (content "mall:<id>").
 *
 * Rules, also on the workbook's "Read me" sheet:
 *   - A blank cell keeps what the site has. Type "none" to clear a value.
 *   - In the shares sheets (Age, SEM, …), a row with any value replaces that
 *     mall's whole breakdown; a row left blank keeps it.
 *   - Percentages are 0–100 (59 or 59%). Counts can have spaces or commas.
 *   - Changing a mall's shopper figures needs its source and "Data as of".
 *   - Screens rows are matched by package code; a new code adds a package.
 *     Removing a row doesn't remove the package (ask an admin).
 */
import { DECK_MALLS, bandShare, mallName, profileSource } from './index';
import type { MallContent } from './index';
import type { MediaConsumption, MediaPackage, Share, ShopperProfile } from './types';
import { siteSpots } from './siteSpots';

/* ---------- What's in the workbook ---------- */

type Num = number | null;
type ProfileKey = keyof ShopperProfile;

interface Field {
  readonly header: string;
  readonly kind: 'count' | 'pct' | 'text' | 'month';
  readonly get: (m: MallContent) => Num | string | null;
  readonly set: (m: Mutable, v: Num | string | null) => void;
  /** Part of the shopper profile: changing it needs a source and date. */
  readonly profile?: boolean;
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };
type Mutable = Writable<Omit<MallContent, 'profile' | 'media' | 'packages'>> & { profile: Writable<ShopperProfile> | null; media: Writable<MediaConsumption> | null; packages: MediaPackage[] };

const EMPTY_PROFILE: ShopperProfile = { monthlyFootcount: null, householdIncome: null, ageBands: [], female: null, male: null, married: null, working: null, lsm: null, affinity: null, race: [], education: [] };
const prof = (m: Mutable) => (m.profile ??= { ...EMPTY_PROFILE });
const media = (m: Mutable) => (m.media ??= {});
const pf = (key: ProfileKey, header: string, kind: Field['kind'] = 'pct'): Field => ({
  header,
  kind,
  profile: true,
  get: (m) => (m.profile?.[key] as Num | string | undefined) ?? null,
  set: (m, v) => {
    (prof(m) as Record<string, unknown>)[key] = v;
  },
});
const md = (key: keyof MediaConsumption, header: string): Field => ({
  header,
  kind: 'pct',
  get: (m) => m.media?.[key] ?? null,
  set: (m, v) => {
    (media(m) as Record<string, unknown>)[key] = v ?? undefined;
  },
});

const MALL_FIELDS: readonly Field[] = [
  { header: 'Shopper data source', kind: 'text', profile: true, get: (m) => (m.profile ? profileSource(m) : null), set: (m, v) => void (prof(m).source = (v as string) ?? undefined) },
  pf('updated', 'Data as of (YYYY-MM)', 'month'),
  { header: 'Visits a year', kind: 'count', get: (m) => m.annualFootcount, set: (m, v) => void (m.annualFootcount = v as Num) },
  pf('monthlyFootcount', 'Shoppers a month', 'count'),
  { header: 'Shop space (m²)', kind: 'count', get: (m) => m.gla, set: (m, v) => void (m.gla = v as Num) },
  pf('female', 'Women %'),
  pf('male', 'Men %'),
  pf('working', 'Working %'),
  pf('parents', 'Parents %'),
  {
    ...pf('postMatric', 'Post-matric %'),
    set: (m, v) => {
      const p = prof(m);
      p.postMatric = v as Num;
      p.education = v == null ? [] : [{ level: 'Post-matric', pct: v as number }];
    },
  },
  pf('married', 'Married or living together %'),
  md('noticeMallAds', 'Recall: notice mall ads %'),
  md('noticeIndoorAds', 'Recall: notice indoor ads %'),
  md('seenLargeScreens', 'Recall: seen large-screen ads %'),
  md('seenDigitalScreens', 'Recall: seen digital-screen ads %'),
];

/** A breakdown that adds up to 100%: one sheet, one column per group. */
interface Shares {
  readonly sheet: string;
  readonly note: string;
  readonly columns: readonly string[];
  readonly get: (m: MallContent, column: string) => Num;
  readonly set: (m: Mutable, rows: Share[]) => void;
}

const norm = (s: string) => s.toLowerCase().replace(/[–—]/g, '-').replace(/[^a-z0-9<+-]/g, '');
const pick = (list: readonly Share[] | undefined, column: string, key = norm) => list?.find((x) => key(x.label) === key(column))?.pct ?? null;
const round1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

const SHARES: readonly Shares[] = [
  {
    sheet: 'Age',
    note: 'Share of shoppers in each age group.',
    columns: ['15-24', '25-34', '35-44', '45-64', '65+'],
    get: (m, c) => (m.profile?.ageBands.length ? round1(bandShare(m, [c])) : null),
    set: (m, rows) => void (prof(m).ageBands = rows.map((r) => ({ band: r.label, pct: r.pct }))),
  },
  {
    sheet: 'SEM',
    note: 'Socio-economic measure: 1 is the lowest living standard, 10 the highest.',
    columns: Array.from({ length: 10 }, (_, i) => `SEM ${i + 1}`),
    get: (m, c) => round1(pick(m.profile?.sem, c)),
    set: (m, rows) => void (prof(m).sem = rows),
  },
  {
    sheet: 'Income',
    note: 'Own income a month (personal income, PPI).',
    columns: ['<R6 000', 'R6 000 - R7 999', 'R8 000 - R9 999', 'R10 000 - R13 999', 'R14 000 - R19 999', 'R20 000 - R24 999', 'R25 000 - R29 999', 'R30 000 - R79 999', 'R80 000 - R99 999', 'R100 000+'],
    // The decks print the top band as "R100 00+".
    get: (m, c) => round1(pick(m.profile?.income, c, (s) => norm(s).replace(/^r10000\+$/, 'r100000+'))),
    set: (m, rows) => void (prof(m).income = rows),
  },
  {
    sheet: 'Language',
    note: 'Home language.',
    columns: ['English', 'Afrikaans', 'isiZulu', 'isiXhosa', 'Sepedi', 'Setswana', 'Sesotho', 'Xitsonga', 'siSwati', 'Tshivenda', 'isiNdebele'],
    get: (m, c) => round1(pick(m.profile?.languages, c)),
    set: (m, rows) => void (prof(m).languages = [...rows].sort((a, b) => b.pct - a.pct)),
  },
  {
    sheet: 'Population group',
    note: 'Population group, as TGI reports it.',
    columns: ['Black', 'White', 'Coloured', 'Indian/Asian'],
    get: (m, c) => round1(m.profile?.race.find((r) => norm(r.group).startsWith(norm(c).slice(0, 5)))?.pct ?? null),
    set: (m, rows) => void (prof(m).race = rows.map((r) => ({ group: r.label, pct: r.pct }))),
  },
  {
    sheet: 'Work status',
    note: 'Work status.',
    columns: ['Employed full-time', 'Employed part-time', 'Not working (retired/student)', 'Unemployed'],
    get: (m, c) => round1(m.profile?.employment?.find((r) => norm(r.label).slice(0, 12) === norm(c).slice(0, 12))?.pct ?? null),
    set: (m, rows) => void (prof(m).employment = rows),
  },
  {
    sheet: 'Generation',
    note: 'Generation.',
    columns: ['Pre-war (before 1946)', 'Baby Boomers (1946–1964)', 'Gen X (1965–1980)', 'Millennials (1981–1996)', 'Gen Z (1997 onwards)'],
    get: (m, c) => round1(m.profile?.generations?.find((r) => norm(r.label).slice(0, 4) === norm(c).slice(0, 4))?.pct ?? null),
    set: (m, rows) => void (prof(m).generations = rows),
  },
];

const SCREEN_HEADERS = ['Mall ID', 'Mall', 'Package code', 'Package name', 'Screen type', 'Screens', 'Where they stand (courts, entrances, nearby stores)'] as const;

/* ---------- Building the workbook ---------- */

const NAVY = 'FF1B3769';
const GREY = 'FFEEF1F6';

export async function buildMallWorkbook(malls: readonly MallContent[] = DECK_MALLS): Promise<{ blob: Blob; fileName: string }> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Primedia Malls';
  const sorted = [...malls].sort((a, b) => mallName(a).localeCompare(mallName(b)));

  const readMe = wb.addWorksheet('Read me');
  readMe.getColumn(1).width = 110;
  [
    ['Primedia Malls – mall data', true],
    ['Correct the figures for each mall, then upload this file on the site (Mall data → Upload). You’ll see every change before anything is saved.', false],
    ['', false],
    ['How to fill it in', true],
    ['• Each sheet has one row per mall. Don’t change the Mall ID column: it’s how rows are matched to malls.', false],
    ['• A blank cell keeps what the site has. To clear a value, type none.', false],
    ['• Percentages are 0 to 100: type 59 or 59%. Counts may have spaces or commas (1 602 677).', false],
    ['• Shares sheets (Age, SEM, Income, Language, Population group, Work status, Generation): fill the whole row. A row with any value replaces that mall’s breakdown, and should add up to about 100%.', false],
    ['• When you change a mall’s shopper figures, fill in its Shopper data source and Data as of (e.g. 2026-11). The one-pagers show the source.', false],
    ['• Screens: one row per package. Correct where the screens stand: courts, entrances and the stores they face, separated by commas. This becomes “Where shoppers see you” on the one-pager. A new package code adds a package; deleting a row doesn’t remove one (ask an admin).', false],
    ['', false],
    ['Where the numbers usually come from', true],
    ['• Shopper profile: TGI South Africa (latest wave) and the mall decks’ Shopper Profile slide.', false],
    ['• Footfall: the landlord’s entrance counts (SACSC).', false],
    ['• Recall: TGI SA, mall visitors in the past 3 months.', false],
  ].forEach(([text, bold], i) => {
    const cell = readMe.getCell(i + 1, 1);
    cell.value = text as string;
    cell.font = { bold: bold as boolean, size: i === 0 ? 16 : 11, color: { argb: bold ? NAVY : 'FF0D1E3F' } };
    cell.alignment = { wrapText: true, vertical: 'top' };
  });

  const header = (ws: import('exceljs').Worksheet, headers: readonly string[], widths: readonly number[]) => {
    ws.addRow(headers);
    const row = ws.getRow(1);
    row.height = 36;
    row.eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
      c.alignment = { wrapText: true, vertical: 'middle' };
    });
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }];
  };
  const idCells = (ws: import('exceljs').Worksheet) => {
    ws.eachRow((row, n) => {
      if (n === 1) return;
      for (const i of [1, 2]) row.getCell(i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREY } };
    });
  };
  const pctRule = (ws: import('exceljs').Worksheet, cols: readonly number[], rows: number) => {
    for (const c of cols) for (let r = 2; r <= rows + 1; r++) {
      ws.getCell(r, c).dataValidation = { type: 'decimal', operator: 'between', formulae: [0, 100], allowBlank: true, showErrorMessage: true, errorTitle: 'Percentage', error: 'Type a percentage from 0 to 100.' };
    }
  };

  const ws = wb.addWorksheet('Malls');
  header(ws, ['Mall ID', 'Mall', 'Province', ...MALL_FIELDS.map((f) => f.header)], [16, 26, 16, ...MALL_FIELDS.map((f) => (f.kind === 'text' ? 40 : 14))]);
  for (const m of sorted) ws.addRow([m.id, mallName(m), m.province, ...MALL_FIELDS.map((f) => f.get(m))]);
  idCells(ws);
  pctRule(ws, MALL_FIELDS.map((f, i) => (f.kind === 'pct' ? i + 4 : 0)).filter(Boolean), sorted.length);
  for (const [i, f] of MALL_FIELDS.entries()) if (f.kind === 'count') ws.getColumn(i + 4).numFmt = '# ##0';

  for (const s of SHARES) {
    const sh = wb.addWorksheet(s.sheet);
    header(sh, ['Mall ID', 'Mall', ...s.columns.map((c) => `${c} %`), 'Total %'], [16, 26, ...s.columns.map(() => 12), 10]);
    sorted.forEach((m, k) => {
      const r = k + 2;
      sh.addRow([m.id, mallName(m), ...s.columns.map((c) => s.get(m, c))]);
      const last = sh.getCell(r, s.columns.length + 3);
      const from = sh.getCell(r, 3).address;
      const to = sh.getCell(r, s.columns.length + 2).address;
      // A running total, so whoever fills it in sees when a row doesn't add up.
      last.value = { formula: `IF(COUNT(${from}:${to})=0,"",SUM(${from}:${to}))` };
      last.font = { bold: true };
    });
    idCells(sh);
    pctRule(sh, s.columns.map((_, i) => i + 3), sorted.length);
    sh.getCell(sorted.length + 3, 1).value = s.note;
    sh.getCell(sorted.length + 3, 1).font = { italic: true, color: { argb: 'FF4B5870' } };
  }

  const sc = wb.addWorksheet('Screens');
  header(sc, SCREEN_HEADERS, [16, 26, 22, 34, 16, 10, 70]);
  for (const m of sorted) for (const p of m.packages) sc.addRow([m.id, mallName(m), p.code, p.name, p.format, p.units, p.sites]);
  idCells(sc);
  sc.getColumn(7).alignment = { wrapText: true, vertical: 'top' };

  const buf = await wb.xlsx.writeBuffer();
  const day = new Date().toISOString().slice(0, 10);
  return { blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName: `Primedia Malls – mall data ${day}.xlsx` };
}

/* ---------- Reading it back ---------- */

export interface Change {
  readonly what: string;
  readonly from: string;
  readonly to: string;
}

export interface MallUpdate {
  readonly id: string;
  readonly name: string;
  readonly next: MallContent;
  readonly changes: readonly Change[];
  /** Worth a look, but saving is allowed. */
  readonly warnings: readonly string[];
  /** Must be fixed in the workbook: this mall can't be saved. */
  readonly errors: readonly string[];
}

export interface WorkbookRead {
  readonly updates: readonly MallUpdate[];
  /** Malls in the workbook with nothing changed. */
  readonly unchanged: number;
  /** Problems not tied to one mall (unknown IDs, missing sheets). */
  readonly problems: readonly string[];
}

type CellValue = import('exceljs').CellValue;

/** A cell as the workbook holds it: a formula's result, rich text joined, a hyperlink's text. */
function plain(v: CellValue): unknown {
  if (v && typeof v === 'object') {
    if ('result' in v) return (v as { result: unknown }).result;
    if ('richText' in v) return (v as { richText: { text: string }[] }).richText.map((t) => t.text).join('');
    if ('text' in v) return (v as { text: unknown }).text;
  }
  return v;
}

const CLEAR = Symbol('clear');
type Read = number | string | typeof CLEAR | undefined;

/** One cell, by the kind of field: undefined for blank (keep), CLEAR for "none", an Error message string for junk. */
function readCell(cell: import('exceljs').Cell, kind: Field['kind'], current?: unknown): { value: Read; error?: string } {
  const raw = plain(cell.value);
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return { value: undefined };
  if (typeof raw === 'string' && /^\s*(none|n\/a|-)\s*$/i.test(raw)) return { value: CLEAR };
  if (kind === 'text') return { value: String(raw).trim() };
  if (kind === 'month') {
    const d = raw instanceof Date ? raw : null;
    const s = d ? `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` : String(raw).trim();
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? { value: s } : { value: undefined, error: `“${String(raw)}” isn’t a month like 2026-11` };
  }
  let n: number;
  let percentFormatted = false;
  if (typeof raw === 'number') {
    n = raw;
    percentFormatted = /%/.test(cell.numFmt ?? '');
  } else {
    const s = String(raw).trim();
    percentFormatted = false;
    n = Number(s.replace(/[\s,]/g, '').replace(/%$/, ''));
  }
  if (!Number.isFinite(n)) return { value: undefined, error: `“${String(raw)}” isn’t a number` };
  if (kind === 'pct') {
    if (percentFormatted) n *= 100;
    n = Math.round(n * 10) / 10;
    // What the site already has isn't checked: re-uploading it changes nothing.
    if ((n < 0 || n > 100) && n !== current) return { value: undefined, error: `${n} isn’t a percentage from 0 to 100` };
  } else {
    n = Math.round(n);
    if (n < 0) return { value: undefined, error: `${n} can’t be negative` };
  }
  return { value: n };
}

const show = (v: unknown) => (v == null || v === '' ? '—' : typeof v === 'number' ? v.toLocaleString('en-ZA') : String(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function readMallWorkbook(file: File, malls: readonly MallContent[] = DECK_MALLS): Promise<WorkbookRead> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const byId = new Map(malls.map((m) => [m.id, m]));
  const problems: string[] = [];
  const work = new Map<string, { next: Mutable; changes: Change[]; warnings: string[]; errors: string[]; profileChanged: boolean }>();
  const entry = (id: string) => {
    let e = work.get(id);
    if (!e) {
      const m = byId.get(id)!;
      const next = JSON.parse(JSON.stringify(m)) as Mutable;
      e = { next, changes: [], warnings: [], errors: [], profileChanged: false };
      work.set(id, e);
    }
    return e;
  };
  const unknown = new Set<string>();
  /** The rows of a sheet as { id, cells by header }. */
  const rowsOf = (name: string) => {
    const ws = wb.getWorksheet(name);
    if (!ws) return null;
    const headers = (ws.getRow(1).values as CellValue[]).map((v) => String(plain(v) ?? '').trim());
    const out: { id: string; row: import('exceljs').Row; col: (header: string) => number }[] = [];
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const id = String(plain(row.getCell(1).value) ?? '').trim();
      if (!id) return;
      if (!byId.has(id)) {
        // The note under a shares sheet isn't a mall.
        if (/^[a-z0-9-]+$/i.test(id)) unknown.add(id);
        return;
      }
      out.push({ id, row, col: (h) => headers.indexOf(h) });
    });
    return out;
  };

  /* Malls */
  const mallRows = rowsOf('Malls');
  if (!mallRows) problems.push('There’s no “Malls” sheet: download a fresh workbook from the site and fill that in.');
  const seen = new Set<string>();
  for (const { id, row, col } of mallRows ?? []) {
    if (seen.has(id)) {
      problems.push(`${id} is on the Malls sheet twice; only the first row was read.`);
      continue;
    }
    seen.add(id);
    const e = entry(id);
    for (const f of MALL_FIELDS) {
      const c = col(f.header);
      if (c < 1) continue;
      const { value, error } = readCell(row.getCell(c), f.kind, f.get(e.next as MallContent));
      if (error) {
        e.errors.push(`${f.header}: ${error}.`);
        continue;
      }
      if (value === undefined) continue;
      const to = value === CLEAR ? null : value;
      const from = f.get(e.next as MallContent);
      if (same(from, to)) continue;
      f.set(e.next, to);
      e.changes.push({ what: f.header, from: show(from), to: show(to) });
      if (f.profile && f.header !== 'Shopper data source' && !f.header.startsWith('Data as of')) e.profileChanged = true;
    }
  }

  /* Shares */
  for (const s of SHARES) {
    const rows = rowsOf(s.sheet);
    if (!rows) continue;
    for (const { id, row, col } of rows) {
      const e = entry(id);
      const read = s.columns.map((c) => ({ c, ...readCell(row.getCell(col(`${c} %`)), 'pct', s.get(e.next as MallContent, c)) }));
      const bad = read.filter((r) => r.error);
      if (bad.length) {
        e.errors.push(...bad.map((r) => `${s.sheet} ${r.c}: ${r.error}.`));
        continue;
      }
      const filled = read.filter((r) => r.value !== undefined);
      if (!filled.length) continue;
      const rowsNext: Share[] = filled.filter((r) => r.value !== CLEAR).map((r) => ({ label: r.c, pct: r.value as number }));
      const before = s.columns.map((c) => s.get(e.next as MallContent, c));
      const after = s.columns.map((c) => rowsNext.find((r) => r.label === c)?.pct ?? null);
      if (same(before, after)) continue;
      s.set(e.next, rowsNext);
      e.profileChanged = true;
      const diffs = s.columns.map((c, i) => (same(before[i], after[i]) ? null : `${c} ${show(before[i])}→${show(after[i])}`)).filter(Boolean);
      e.changes.push({ what: s.sheet, from: '', to: diffs.join(', ') });
      const total = rowsNext.reduce((n, r) => n + r.pct, 0);
      if (rowsNext.length && Math.abs(total - 100) > 2) e.warnings.push(`${s.sheet} adds up to ${Math.round(total * 10) / 10}%, not 100%.`);
    }
  }

  /* Screens */
  const screenRows = rowsOf('Screens');
  for (const { id, row } of screenRows ?? []) {
    const e = entry(id);
    const get = (i: number) => String(plain(row.getCell(i).value) ?? '').trim();
    const code = get(3);
    if (!code) continue;
    const units = readCell(row.getCell(6), 'count');
    if (units.error) {
      e.errors.push(`Screens ${code}: ${units.error}.`);
      continue;
    }
    const packages = e.next.packages as MediaPackage[];
    const i = packages.findIndex((p) => p.code === code);
    const cur = i >= 0 ? packages[i] : null;
    const next: MediaPackage = {
      ...(cur ?? { code, name: '', format: '', units: null, sites: '', slide: 0 }),
      name: get(4) || cur?.name || code,
      format: get(5) || cur?.format || '',
      units: units.value === undefined ? cur?.units ?? null : units.value === CLEAR ? null : (units.value as number),
      sites: get(7) || cur?.sites || '',
    };
    if (!next.format) {
      e.errors.push(`Screens ${code}: fill in the screen type (e.g. Digi Nav).`);
      continue;
    }
    if (cur && same(cur, next)) continue;
    const parts = cur
      ? (['name', 'format', 'units', 'sites'] as const).filter((k) => !same(cur[k], next[k])).map((k) => `${k === 'sites' ? 'where' : k === 'units' ? 'screens' : k}: ${show(cur[k])} → ${show(next[k])}`)
      : [`new package: ${next.units ?? '?'} ${next.format}, ${next.sites || 'no location yet'}`];
    if (i >= 0) packages[i] = next;
    else packages.push(next);
    e.changes.push({ what: `Screens ${code}`, from: '', to: parts.join('; ') });
    const spots = siteSpots(next.sites, [mallName(e.next as MallContent), e.next.name, id.replace(/-/g, ' ')]);
    if (!spots.places.length && !spots.stores.length) e.warnings.push(`Screens ${code}: no court, entrance or store could be read from “${next.sites}”. The one-pager will use a general line.`);
  }

  if (unknown.size) problems.push(`Not malls on the site, so skipped: ${[...unknown].slice(0, 8).join(', ')}${unknown.size > 8 ? ` and ${unknown.size - 8} more` : ''}. Mall IDs must stay as downloaded; ask an admin to add a new mall first.`);

  const updates: MallUpdate[] = [];
  let unchanged = 0;
  for (const [id, e] of work) {
    if (!e.changes.length && !e.errors.length) {
      unchanged += 1;
      continue;
    }
    const p = e.next.profile;
    if (e.profileChanged) {
      if (!p?.source?.trim()) e.errors.push('Shopper figures changed: fill in the Shopper data source.');
      if (!p?.updated) e.errors.push('Shopper figures changed: fill in Data as of (e.g. 2026-11).');
    }
    if (p?.female != null && p.male != null && Math.abs(p.female + p.male - 100) > 1) e.warnings.push(`Women ${p.female}% + men ${p.male}% = ${p.female + p.male}%.`);
    if (e.next.annualFootcount && p?.monthlyFootcount && Math.abs(e.next.annualFootcount / 12 - p.monthlyFootcount) / p.monthlyFootcount > 0.35) {
      e.warnings.push(`Visits a year (${show(e.next.annualFootcount)}) and shoppers a month (${show(p.monthlyFootcount)}) don’t agree: a year is usually about 12 months’ worth.`);
    }
    updates.push({ id, name: mallName(byId.get(id)!), next: e.next as MallContent, changes: e.changes, warnings: e.warnings, errors: e.errors });
  }
  updates.sort((a, b) => b.errors.length - a.errors.length || a.name.localeCompare(b.name));
  return { updates, unchanged, problems };
}

/* ---------- How complete each mall's data is ---------- */

export interface Health {
  readonly checks: readonly { readonly label: string; readonly ok: boolean }[];
  /** Still on the 2022 proposal deck, or no date on the figures. */
  readonly old: boolean;
  readonly asOf: string | null;
  readonly missing: number;
}

export function mallHealth(m: MallContent): Health {
  const p = m.profile;
  const words = [mallName(m), m.name, m.id.replace(/-/g, ' ')];
  const checks = [
    { label: 'Footfall', ok: Boolean(m.annualFootcount || p?.monthlyFootcount) },
    { label: 'Women and men', ok: p?.female != null && p?.male != null },
    { label: 'Age', ok: Boolean(p?.ageBands.length) },
    { label: 'SEM', ok: Boolean(p?.sem?.length) },
    { label: 'Income', ok: Boolean(p?.income?.length) },
    { label: 'Recall', ok: m.media?.seenDigitalScreens != null },
    { label: 'Screen locations', ok: m.packages.length > 0 && m.packages.every((pkg) => { const s = siteSpots(pkg.sites, words); return s.places.length + s.stores.length > 0; }) },
  ];
  const sums = [p?.ageBands.map((b) => b.pct), p?.sem?.map((x) => x.pct), p?.income?.map((x) => x.pct), p?.languages?.map((x) => x.pct), p?.race.map((x) => x.pct), p?.employment?.map((x) => x.pct), p?.generations?.map((x) => x.pct)];
  checks.push({ label: 'Shares add up', ok: sums.every((l) => !l?.length || Math.abs(l.reduce((a, b) => a + b, 0) - 100) <= 3) });
  const old = !p?.updated || /2022/.test(profileSource(m));
  return { checks, old, asOf: p?.updated ?? null, missing: checks.filter((c) => !c.ok).length };
}
