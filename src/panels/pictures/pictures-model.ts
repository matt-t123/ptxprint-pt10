/**
 * The Pictures tab's logic, ported from PTXprint (gtkpiclist.py's form, piclist.py's PicChecks and
 * newBase, gtkview.py's credit overlay): no PAPI, unit-tested. The engine reads and writes the
 * files with PTXprint's own Piclist and PicChecks (engine/bridge/cmd_pictures.py).
 */

/** A picture's fields as PTXprint stores them in the picture list (anchor, caption, src, size…) */
export type PicFields = Record<string, string>;

/** A picture as `listPictures` gives it */
export type PicRow = {
  fields: PicFields;
  /** Its file was found where PTXprint looks */
  found: boolean;
  file: string;
  /** View.py picMedia: the media PTXprint assumes, and those the artist allows */
  mediaDefault: string;
  mediaLimit: string;
  /** The artist is one PTXprint knows: the copyright attribution is automatic */
  copyrightKnown: boolean;
};

/** One picture's Checklist values, by PTXprint's widget ids (PicChecks.loadpic / savepic) */
export type CheckValues = {
  r_picclear: string;
  fcb_picaccept: string;
  r_picreverse: string;
  fcb_pubusage: string;
  r_pubclear: string;
  r_pubnoise: string;
  fcb_pubaccept: string;
  r_pubapprove: string;
  c_pubApproved: boolean;
  t_pubInits: string;
  t_pubApprDate: string;
  txbf_picNotes: string;
  t_piccreditbox: string;
  l_piccredit: string;
};

export type PictureListing = {
  config: string;
  exists: boolean;
  /** Sha256 of the picture list read ("" for none) */
  base: string;
  unreadable: string[];
  pics: PicRow[];
  includePictures: boolean;
  checks: Record<string, CheckValues>;
  sharedBase: string;
  projectBase: string;
  folders: string[];
  /** Picture files PTXprint can use, by name (for Add) */
  images: string[];
};

/** `extras.pictures` (engine/bridge/cmd_pictures.py PicturesApplier) */
export type PicturesExtra = { config: string; base: string; pics: PicFields[] };
export type CreditAll = {
  text: string;
  box: string;
  from: string;
  overwrite: boolean;
  srcs: string[];
};
/** `extras.pubChecks` (PubChecksApplier) */
export type PubChecksExtra = {
  config: string;
  projectBase: string;
  sharedBase: string;
  checks: Record<string, CheckValues>;
  creditAll?: CreditAll[];
};

export const DEFAULT_CHECKS: CheckValues = {
  r_picclear: 'unknown',
  fcb_picaccept: 'Unknown',
  r_picreverse: 'OK',
  fcb_pubusage: 'Unknown',
  r_pubclear: 'unchecked',
  r_pubnoise: 'unchecked',
  fcb_pubaccept: 'Unknown',
  r_pubapprove: 'scopeAny',
  c_pubApproved: false,
  t_pubInits: '',
  t_pubApprDate: '',
  txbf_picNotes: '',
  t_piccreditbox: '',
  l_piccredit: '',
};

const CHECK_KEYS: (keyof CheckValues)[] = [
  'r_picclear',
  'fcb_picaccept',
  'r_picreverse',
  'fcb_pubusage',
  'r_pubclear',
  'r_pubnoise',
  'fcb_pubaccept',
  'r_pubapprove',
  'c_pubApproved',
  't_pubInits',
  't_pubApprDate',
  'txbf_picNotes',
  't_piccreditbox',
  'l_piccredit',
];

/** Piclist.py `_checks`: what an unchecked picture reads as (for the checklist filter) */
const CHECK_DEFAULTS: [keyof CheckValues, string][] = [
  ['r_picclear', 'unknown'],
  ['fcb_picaccept', 'Unknown'],
  ['r_picreverse', 'OK'],
  ['fcb_pubusage', 'Unknown'],
  ['r_pubclear', 'unchecked'],
  ['r_pubnoise', 'unchecked'],
  ['fcb_pubaccept', 'Unknown'],
  ['t_piccreditbox', ''],
  ['l_piccredit', ''],
];

/** Piclist.py picCode: the library code of an illustration file (cn01617), or "" */
export function picCode(src: string): string {
  const dot = src.lastIndexOf('.');
  const name = (dot >= 0 ? src.slice(0, dot) : src).split(/[\\/]/).pop() ?? '';
  const m = /_?([a-z]{2})(\d{5})[abc]?$/i.exec(name);
  return m ? `${m[1]}${m[2]}`.toLowerCase() : '';
}

/** Piclist.py newBase: the key PTXprint keeps a picture's checks under */
export function newBase(src: string): string {
  const code = picCode(src);
  if (code) return code;
  const dot = src.lastIndexOf('.');
  const name = (dot >= 0 ? src.slice(0, dot) : src).split(/[\\/]/).pop() ?? '';
  return name.toLowerCase().replace(/[()&+,.;: -]/g, '_');
}

/** Utils.py f2s: a number as PTXprint stores it (up to 3 decimals, no trailing zeros) */
export function f2s(x: number, dp = 3): string {
  let res = x.toFixed(dp);
  if (res.endsWith(`.${'0'.repeat(dp)}`)) return res.slice(0, -dp - 1);
  res = res.replace(/0*$/, '');
  return res === '' ? '0' : res;
}

/** The Scale box shows a percentage (gtkpiclist.py _loadrow) */
export function scalePercent(scale: string | undefined): number {
  const n = Number(scale ?? '1');
  return Number.isFinite(n) && scale !== '' ? Math.round(n * 100 * 1000) / 1000 : 100;
}

/** …stored as a fraction (updateinfo: f2s(percent / 100)) */
export function scaleValue(percent: number): string {
  return f2s(percent / 100);
}

export type PositionForm = { vertical: string; horiz: string; lines: number };

function pageLetter(size: string | undefined): string {
  if (size === 'page') return 'P';
  if (size === 'full') return 'F';
  return '';
}

/**
 * Gtkview.py _updatePgPosOptions: the Vertical position choices for a frame size (a page-sized
 * picture's carry P or F: Pt, Pc, Pb)
 */
export function verticalChoices(size: string | undefined): string[] {
  const s = pageLetter(size);
  if (s) return [`${s}t`, `${s}c`, `${s}b`];
  if (size === 'span') return ['t', 'b', 'B'];
  return ['t', 'b', 'h', 'p', 'c'];
}

/** Gtkview.py _updateHorizOptions: Center only for a page size, Before verse or After paragraph */
export function horizChoices(size: string | undefined, vertical: string): string[] {
  const centre = !!pageLetter(size) || vertical === 'h' || vertical === 'p';
  return ['l', ...(centre ? ['c'] : []), 'r', 'i', 'o', '-'];
}

/**
 * Gtkview.py onPgPosChanged: Number of lines (or paragraphs) is used only after a paragraph or in a
 * cutout
 */
export function linesUsed(vertical: string): boolean {
  return vertical === 'p' || vertical === 'c';
}

/**
 * Gtkpiclist.py row_select: a picture's pgpos as the Vertical position, Horizontal position and
 * Number of lines boxes show it (a page size's vertical keeps its P or F, so it joins back the
 * same)
 */
export function splitPgpos(pgposIn: string | undefined, size: string | undefined): PositionForm {
  const pgpos = (pgposIn ?? '').replace(/^([PF])([lcrio])([tfb])/, '$1$3$2');
  const pf = pgpos !== '' && 'PF'.includes(pgpos.slice(0, 1));
  const letter = pageLetter(size) || (pf ? pgpos.slice(0, 1) : '');
  if (letter) {
    const rest = pf ? pgpos.slice(1) : pgpos;
    const hasVertical = rest !== '' && 'tcb'.includes(rest[0]);
    const horiz = /^[lcrio]/.exec(hasVertical ? rest.slice(1) : rest)?.[0] ?? 'c';
    return { vertical: `${letter}${hasVertical ? rest[0] : 'c'}`, horiz, lines: 0 };
  }
  const vertical = pgpos.slice(0, 1) || 't';
  const horiz = size === 'span' ? '-' : (/^[lcrio-]/.exec(pgpos.slice(1))?.[0] ?? '');
  const n = Number(pgpos.replace(/^[^\-\d.]*/, ''));
  const lines = Number.isFinite(n) && /[\d]/.test(pgpos) ? Math.trunc(n * 100) / 100 : 0;
  return { vertical, horiz, lines };
}

/**
 * Gtkview.py onSizeChanged: a new frame size starts at its first position (a page size centred),
 * Span width with no horizontal position, Column width on the left
 */
export function positionForSize(size: string, form: PositionForm): PositionForm {
  const s = pageLetter(size);
  if (s) {
    const vertical = `${s}c`;
    const ok = form.horiz === '' || horizChoices(size, vertical).includes(form.horiz);
    return { vertical, horiz: ok ? form.horiz : 'l', lines: 0 };
  }
  if (size === 'span') return { vertical: 't', horiz: '-', lines: form.lines };
  return { vertical: 't', horiz: 'l', lines: form.lines };
}

/**
 * Gtkview.py onPgPosChanged / _updateHorizOptions: a horizontal position the new vertical one can't
 * have becomes Left; paragraphs are whole numbers
 */
export function positionForVertical(
  size: string | undefined,
  form: PositionForm,
  vertical: string,
): PositionForm {
  let { horiz } = form;
  if (size === 'span') horiz = '-';
  else if (horiz !== '' && !horizChoices(size, vertical).includes(horiz)) horiz = 'l';
  return { vertical, horiz, lines: vertical === 'p' ? Math.trunc(form.lines) : form.lines };
}

/** Gtkpiclist.py get_pgpos: the boxes back into a pgpos */
export function joinPgpos(form: PositionForm): string {
  let res = `${form.vertical}${form.horiz}`.replaceAll('-', '');
  res = res.replace(/([PF])([tcb])([lcrio])/, '$1$3$2');
  if (res.length && 'PF'.includes(res[0])) res = res.replace(/^c+|c+$/g, '');
  if (form.lines !== 0 && res.length && linesUsed(res[0])) res += f2s(form.lines);
  return res;
}

/** Gtkpiclist.py mask_media: which media boxes are ticked and which can be changed */
export function mediaState(
  media: string | undefined,
  row: Pick<PicRow, 'mediaDefault' | 'mediaLimit'>,
): Record<'p' | 'a' | 'w', { checked: boolean; enabled: boolean }> {
  const limit = row.mediaLimit || 'paw';
  const shown = media === undefined || media === '' ? row.mediaDefault || 'paw' : media;
  const one = (c: 'p' | 'a' | 'w') => ({ checked: shown.includes(c), enabled: limit.includes(c) });
  return { p: one('p'), a: one('a'), w: one('w') };
}

/** Gtkpiclist.py item_changed: the media ticked, "x" for none */
export function mediaValue(checked: { p: boolean; a: boolean; w: boolean }): string {
  const v = (['p', 'a', 'w'] as const).filter((c) => checked[c]).join('');
  return v === '' ? 'x' : v;
}

/** PicChecks.onReverseRadioChanged: Always / Never mirror set and lock the Mirror box */
export function mirrorLock(picreverse: string): string | undefined {
  if (picreverse === 'always') return 'both';
  if (picreverse === 'never') return '';
  return undefined;
}

/**
 * PicChecks.filter (the Filter checklist box: 0 All, 1 All unknown, 2 Any unknown, 3 Approved),
 * then Exclude matched
 */
export function passesCheckFilter(
  checks: CheckValues | undefined,
  filter: number,
  invert: boolean,
): boolean {
  if (filter <= 0) return true;
  const c = checks ?? DEFAULT_CHECKS;
  let res: boolean;
  if (filter === 3) res = c.c_pubApproved;
  else {
    const unset = CHECK_DEFAULTS.map(([k, v]) => String(c[k] ?? v) === v);
    res = filter === 1 ? unset.every(Boolean) : unset.some(Boolean);
  }
  return invert ? !res : res;
}

/** Gtkview.py updatePicList: Show active books lists only the books chosen */
export function passesBookFilter(pic: PicFields, books: readonly string[] | undefined): boolean {
  if (!books || books.length === 0) return true;
  return books.includes((pic.anchor ?? '').slice(0, 3));
}

export type CreditForm = { vpos: string; hpos: string; rotate: string; box: string };

/** Gtkview.py onOverlayCreditClicked: the stored credit position as the overlay's boxes */
export function parseCreditBox(stored: string): CreditForm {
  const s = stored || 'bl,0,None';
  const m = /^([tcb]?)([lrc]?),(-?9?0?|None),(\w*)/.exec(s);
  if (!m) return { vpos: 'b', hpos: 'l', rotate: '0', box: 'None' };
  return { vpos: m[1], hpos: m[2], rotate: m[3] || '0', box: m[4] || 'None' };
}

/** …and back (an empty box is "no box", as TeX expects) */
export function joinCreditBox(form: CreditForm): string {
  const box = form.box === 'None' || form.box === '<Enter ID>' ? '' : form.box;
  return `${form.vpos}${form.hpos},${form.rotate || '0'},${box}`;
}

/**
 * Gtkpiclist.py onPlAddClicked: a new picture keeps the selected one's size, position, scale,
 * mirroring and media; what belongs to that picture is cleared
 */
export function newPicture(from: PicFields | undefined, src: string): PicFields {
  const res: PicFields = {};
  ['size', 'pgpos', 'scale', 'mirror', 'media'].forEach((k) => {
    if (from?.[k]) res[k] = from[k];
  });
  if (!res.size) res.size = 'col';
  res.anchor = '';
  res.src = src;
  return res;
}

/** Why a picture can't be kept as it is (PTXprint's own message for a missing anchor), or "" */
export function anchorProblem(anchor: string | undefined): boolean {
  return !/^[0-9A-Z]{3}[LR]? \S/.test((anchor ?? '').trim()) || (anchor ?? '').includes('|');
}

/** A text the picture list can't hold (one line, no double quotes) */
export function fieldProblem(value: string): boolean {
  return /["\r\n]/.test(value);
}

function sameFields(a: PicFields, b: PicFields): boolean {
  const ka = Object.keys(a).filter((k) => a[k] !== '');
  const kb = Object.keys(b).filter((k) => b[k] !== '');
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}

/** The `pictures` extra for an edited list, or undefined when it is the list as read */
export function picturesExtra(
  listing: PictureListing,
  pics: readonly PicFields[],
): PicturesExtra | undefined {
  const same =
    pics.length === listing.pics.length &&
    pics.every((p, i) => sameFields(p, listing.pics[i].fields));
  if (same) return undefined;
  const clean = pics.map((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '')));
  return { config: listing.config, base: listing.base, pics: clean };
}

function sameChecks(a: CheckValues, b: CheckValues): boolean {
  return CHECK_KEYS.every((k) => a[k] === b[k]);
}

/** The `pubChecks` extra, or undefined when nothing differs from what was read */
export function pubChecksExtra(
  listing: PictureListing,
  checks: Readonly<Record<string, CheckValues>>,
  creditAll: readonly CreditAll[] = [],
): PubChecksExtra | undefined {
  const changed = Object.fromEntries(
    Object.entries(checks).filter(
      ([base, v]) => !sameChecks(v, listing.checks[base] ?? DEFAULT_CHECKS),
    ),
  );
  if (Object.keys(changed).length === 0 && creditAll.length === 0) return undefined;
  return {
    config: listing.config,
    projectBase: listing.projectBase,
    sharedBase: listing.sharedBase,
    checks: changed,
    ...(creditAll.length ? { creditAll: [...creditAll] } : {}),
  };
}

/**
 * Gtkview.py setMultiCreditOverlays, as the list shows it: the pictures of the same series get the
 * credit (unless they have one and Overwrite is off)
 */
export function applyCreditToSeries(
  checks: Readonly<Record<string, CheckValues>>,
  srcs: readonly string[],
  from: string,
  credit: { text: string; box: string; overwrite: boolean },
): Record<string, CheckValues> {
  const series = picCode(from).slice(0, 2);
  const res = { ...checks };
  if (!series) return res;
  srcs
    .filter((src) => picCode(src) && picCode(src).slice(0, 2) === series)
    .forEach((src) => {
      const base = newBase(src);
      const cur = res[base] ?? DEFAULT_CHECKS;
      if (credit.overwrite || !cur.l_piccredit)
        res[base] = { ...cur, l_piccredit: credit.text, t_piccreditbox: credit.box };
    });
  return res;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Pictures from an engine result: only string fields are kept */
export function toPics(v: unknown): PicFields[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(isRecord)
    .map((p) =>
      Object.fromEntries(
        Object.entries(p).filter((e): e is [string, string] => typeof e[1] === 'string'),
      ),
    );
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function toChecks(v: unknown): CheckValues {
  const r = isRecord(v) ? v : {};
  const res: CheckValues = { ...DEFAULT_CHECKS };
  CHECK_KEYS.forEach((k) => {
    const x = r[k];
    if (k === 'c_pubApproved') res.c_pubApproved = x === true;
    else if (typeof x === 'string') res[k] = x;
  });
  return res;
}

/** `listPictures`' result, checked */
export function toListing(r: Record<string, unknown>): PictureListing {
  const rows = Array.isArray(r.pics) ? r.pics.filter(isRecord) : [];
  const checks = isRecord(r.checks) ? r.checks : {};
  return {
    config: str(r.config),
    exists: r.exists === true,
    base: str(r.base),
    unreadable: Array.isArray(r.unreadable) ? r.unreadable.map(String) : [],
    pics: rows.map((p) => ({
      fields: toPics([p.fields])[0] ?? {},
      found: p.found === true,
      file: str(p.file),
      mediaDefault: str(p.mediaDefault),
      mediaLimit: str(p.mediaLimit),
      copyrightKnown: p.copyrightKnown === true,
    })),
    includePictures: r.includePictures === true,
    checks: Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, toChecks(v)])),
    sharedBase: str(r.sharedBase),
    projectBase: str(r.projectBase),
    folders: Array.isArray(r.folders) ? r.folders.map(String) : [],
    images: Array.isArray(r.images) ? r.images.map(String) : [],
  };
}

/** An unsaved `pictures` extra from a draft, if it is one */
export function draftPictures(v: unknown): PicturesExtra | undefined {
  if (!isRecord(v) || !Array.isArray(v.pics)) return undefined;
  return { config: str(v.config), base: str(v.base), pics: toPics(v.pics) };
}

/** An unsaved `pubChecks` extra's checklist values, by picture */
export function draftChecks(v: unknown): Record<string, CheckValues> {
  if (!isRecord(v) || !isRecord(v.checks)) return {};
  return Object.fromEntries(Object.entries(v.checks).map(([k, c]) => [k, toChecks(c)]));
}

/**
 * The listing further edits build on: unsaved changes keep the file hashes they were made from, so
 * Save still refuses them after another program changed the files
 */
export function editBase(
  listing: PictureListing,
  pictures: unknown,
  pubChecks: unknown,
): PictureListing {
  const p = draftPictures(pictures);
  const c = isRecord(pubChecks) ? pubChecks : undefined;
  return {
    ...listing,
    ...(p ? { base: p.base } : {}),
    ...(c ? { projectBase: str(c.projectBase), sharedBase: str(c.sharedBase) } : {}),
  };
}

/** Unsaved picture or checklist changes whose files another program has changed since */
export function staleDrafts(
  listing: PictureListing,
  pictures: unknown,
  pubChecks: unknown,
): { pictures: boolean; checks: boolean } {
  const from = editBase(listing, pictures, pubChecks);
  return {
    pictures: !!draftPictures(pictures) && from.base !== listing.base,
    checks:
      isRecord(pubChecks) &&
      (from.projectBase !== listing.projectBase || from.sharedBase !== listing.sharedBase),
  };
}
