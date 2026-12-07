// Unit tests for the Pictures tab's logic (src/panels/pictures/pictures-model.ts), ported from
// PTXprint's gtkpiclist.py / piclist.py. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyCreditToSeries,
  DEFAULT_CHECKS,
  draftChecks,
  draftPictures,
  editBase,
  staleDrafts,
  f2s,
  horizChoices,
  joinCreditBox,
  linesUsed,
  positionForSize,
  positionForVertical,
  verticalChoices,
  joinPgpos,
  mediaState,
  mediaValue,
  mirrorLock,
  newBase,
  newPicture,
  parseCreditBox,
  passesBookFilter,
  passesCheckFilter,
  picCode,
  picturesExtra,
  pubChecksExtra,
  scalePercent,
  scaleValue,
  splitPgpos,
  toListing,
  anchorProblem,
  fieldProblem,
} from '../src/panels/pictures/pictures-model.ts';
import { ENGINE_COMMANDS } from '../src/engine/engine-commands.ts';

const glade = JSON.parse(
  readFileSync(new URL('../src/panels/pictures/pictures-glade.json', import.meta.url), 'utf8'),
);
const strings = JSON.parse(
  readFileSync(new URL('../contributions/localizedStrings.json', import.meta.url), 'utf8'),
).localizedStrings.en;

test('picCode and newBase match piclist.py', () => {
  assert.equal(picCode('CN01673C.JPG'), 'cn01673');
  assert.equal(picCode('figures/ab12345c.tif'), 'ab12345');
  assert.equal(picCode('my picture.png'), '');
  assert.equal(newBase('CN01673C.JPG'), 'cn01673');
  assert.equal(newBase('My (best) pic, 2.png'), 'my__best__pic__2');
});

test('f2s and the Scale box (percent shown, fraction stored)', () => {
  assert.equal(f2s(1), '1');
  assert.equal(f2s(0.8), '0.8');
  assert.equal(f2s(0.125), '0.125');
  assert.equal(scalePercent(undefined), 100);
  assert.equal(scalePercent('0.7'), 70);
  assert.equal(scaleValue(85), '0.85');
});

test('pgpos splits into the position boxes and joins back as gtkpiclist.py does', () => {
  assert.deepEqual(splitPgpos('tl', 'col'), { vertical: 't', horiz: 'l', lines: 0 });
  assert.deepEqual(splitPgpos('', 'col'), { vertical: 't', horiz: '', lines: 0 });
  assert.deepEqual(splitPgpos('t', 'span'), { vertical: 't', horiz: '-', lines: 0 });
  assert.deepEqual(splitPgpos('cl2', 'col'), { vertical: 'c', horiz: 'l', lines: 2 });
  assert.deepEqual(splitPgpos('Plt', 'page'), { vertical: 'Pt', horiz: 'l', lines: 0 });
  assert.equal(joinPgpos({ vertical: 't', horiz: 'r', lines: 0 }), 'tr');
  assert.equal(joinPgpos({ vertical: 't', horiz: '-', lines: 0 }), 't');
  assert.equal(joinPgpos({ vertical: 'c', horiz: 'l', lines: 2.5 }), 'cl2.5');
  assert.equal(joinPgpos({ vertical: 'p', horiz: 'r', lines: -1 }), 'pr-1');
  assert.equal(joinPgpos({ vertical: 'b', horiz: 'l', lines: 3 }), 'bl', 'lines only for p and c');
});

test('a page-sized picture keeps its P or F through the position boxes (get_pgpos forms)', () => {
  // what gtkpiclist.py get_pgpos stores for each Vertical x Horizontal of a Page (in margins) picture
  const stored = {
    'Pt l': 'Plt',
    'Pt c': 'Pct',
    'Pc l': 'Pl',
    'Pc c': 'P',
    'Pb r': 'Prb',
    'Pb c': 'Pcb',
  };
  for (const [form, pgpos] of Object.entries(stored)) {
    const [vertical, horiz] = form.split(' ');
    assert.equal(joinPgpos({ vertical, horiz, lines: 0 }), pgpos, form);
    assert.deepEqual(splitPgpos(pgpos, 'page'), { vertical, horiz, lines: 0 }, pgpos);
  }
  assert.deepEqual(splitPgpos('Fct', 'full'), { vertical: 'Ft', horiz: 'c', lines: 0 });
});

test('position choices follow the frame size and vertical position, as PTXprint offers them', () => {
  assert.deepEqual(verticalChoices('col'), ['t', 'b', 'h', 'p', 'c']);
  assert.deepEqual(verticalChoices(undefined), ['t', 'b', 'h', 'p', 'c']);
  assert.deepEqual(verticalChoices('span'), ['t', 'b', 'B']);
  assert.deepEqual(verticalChoices('page'), ['Pt', 'Pc', 'Pb']);
  assert.deepEqual(verticalChoices('full'), ['Ft', 'Fc', 'Fb']);
  for (const v of verticalChoices('col'))
    assert.ok(
      glade.choices.fcb_plPgPos.some((o) => o.value === v),
      v,
    );
  assert.deepEqual(horizChoices('col', 't'), ['l', 'r', 'i', 'o', '-'], 'no Center at the top');
  assert.deepEqual(horizChoices('col', 'p'), ['l', 'c', 'r', 'i', 'o', '-']);
  assert.deepEqual(horizChoices('page', 'Pt'), ['l', 'c', 'r', 'i', 'o', '-']);
  assert.equal(linesUsed('p'), true);
  assert.equal(linesUsed('c'), true);
  assert.equal(linesUsed('t'), false);
  assert.equal(linesUsed('Pc'), false);
  // a new size starts where PTXprint's does
  const form = { vertical: 'p', horiz: 'c', lines: 2 };
  assert.equal(joinPgpos(positionForSize('page', form)), 'P');
  assert.equal(joinPgpos(positionForSize('span', form)), 't');
  assert.equal(joinPgpos(positionForSize('col', form)), 'tl');
  // a vertical position that can't be centred moves a centred picture to the left
  assert.deepEqual(positionForVertical('col', form, 't'), { vertical: 't', horiz: 'l', lines: 2 });
  assert.deepEqual(positionForVertical('col', { ...form, lines: 1.5 }, 'p'), {
    vertical: 'p',
    horiz: 'c',
    lines: 1,
  });
  assert.equal(positionForVertical('span', form, 'B').horiz, '-');
});

test('media boxes: shown from the media or the artist default, limited by the artist', () => {
  const row = { mediaDefault: 'p', mediaLimit: 'pa' };
  const m = mediaState(undefined, row);
  assert.equal(m.p.checked, true);
  assert.equal(m.a.checked, false);
  assert.equal(m.w.enabled, false);
  assert.equal(mediaState('aw', row).a.checked, true);
  assert.equal(mediaValue({ p: true, a: false, w: true }), 'pw');
  assert.equal(mediaValue({ p: false, a: false, w: false }), 'x');
});

test('Always / Never mirror lock the Mirror box', () => {
  assert.equal(mirrorLock('always'), 'both');
  assert.equal(mirrorLock('never'), '');
  assert.equal(mirrorLock('OK'), undefined);
});

test('checklist filter and Exclude matched follow PicChecks.filter', () => {
  const unchecked = { ...DEFAULT_CHECKS };
  const some = { ...DEFAULT_CHECKS, r_picclear: 'yes' };
  const approved = { ...DEFAULT_CHECKS, c_pubApproved: true };
  assert.equal(passesCheckFilter(some, 0, false), true);
  assert.equal(passesCheckFilter(unchecked, 1, false), true);
  assert.equal(passesCheckFilter(some, 1, false), false);
  assert.equal(passesCheckFilter(some, 2, false), true);
  assert.equal(passesCheckFilter(approved, 3, false), true);
  assert.equal(passesCheckFilter(approved, 3, true), false);
  assert.equal(passesBookFilter({ anchor: 'JHN 4.6' }, ['JHN']), true);
  assert.equal(passesBookFilter({ anchor: 'MAT 1.1' }, ['JHN']), false);
  assert.equal(passesBookFilter({ anchor: 'MAT 1.1' }, []), true);
});

test('credit overlay position round-trips (an empty box is no box)', () => {
  assert.deepEqual(parseCreditBox(''), { vpos: 'b', hpos: 'l', rotate: '0', box: 'None' });
  assert.deepEqual(parseCreditBox('tr,90,Dark'), {
    vpos: 't',
    hpos: 'r',
    rotate: '90',
    box: 'Dark',
  });
  assert.equal(joinCreditBox({ vpos: 'b', hpos: 'l', rotate: '0', box: 'None' }), 'bl,0,');
  assert.equal(
    joinCreditBox({ vpos: 't', hpos: 'c', rotate: '-90', box: 'Light' }),
    'tc,-90,Light',
  );
});

test('credit to all images of a series: same publisher prefix, existing ones kept unless overwrite', () => {
  const checks = { cn00002: { ...DEFAULT_CHECKS, l_piccredit: 'old' } };
  const srcs = ['CN00001.jpg', 'CN00002.jpg', 'HK00003.jpg', 'plain.png'];
  const res = applyCreditToSeries(checks, srcs, 'CN09999.jpg', {
    text: '© DCC',
    box: 'bl,0,',
    overwrite: false,
  });
  assert.equal(res.cn00001.l_piccredit, '© DCC');
  assert.equal(res.cn00002.l_piccredit, 'old');
  assert.equal(res.hk00003, undefined);
  const over = applyCreditToSeries(checks, srcs, 'CN09999.jpg', {
    text: 'new',
    box: '',
    overwrite: true,
  });
  assert.equal(over.cn00002.l_piccredit, 'new');
});

test('Add keeps size, position, scale, mirroring and media; clears the rest', () => {
  const p = newPicture(
    {
      anchor: 'JHN 1.1',
      caption: 'c',
      src: 'a.jpg',
      size: 'span',
      pgpos: 'b',
      scale: '0.5',
      copy: 'x',
    },
    'b.jpg',
  );
  assert.deepEqual(p, { size: 'span', pgpos: 'b', scale: '0.5', anchor: '', src: 'b.jpg' });
  assert.deepEqual(newPicture(undefined, 'c.jpg'), { size: 'col', anchor: '', src: 'c.jpg' });
  assert.equal(anchorProblem(''), true);
  assert.equal(anchorProblem('JHN 4.6'), false);
  assert.equal(anchorProblem('JHNR 4.6'), false);
  assert.equal(anchorProblem('GLO k.Altar'), false);
  assert.equal(fieldProblem('say "hi"'), true);
  assert.equal(fieldProblem('fine'), false);
});

const listing = toListing({
  config: 'Default',
  exists: true,
  base: 'abc',
  pics: [
    { fields: { anchor: 'JHN 4.6', src: 'CN01673C.JPG', size: 'col' }, found: true },
    { fields: { anchor: 'JHN 2.15', src: 'LB00316C.JPG', size: 'col', n: 3 }, found: false },
  ],
  checks: { cn01673: { ...DEFAULT_CHECKS, r_picclear: 'yes' } },
  sharedBase: 's',
  projectBase: 'p',
  images: ['a.jpg'],
});

test('listPictures results are read safely; edits become the pictures extra, undone edits none', () => {
  assert.equal(listing.pics.length, 2);
  assert.deepEqual(listing.pics[1].fields, {
    anchor: 'JHN 2.15',
    src: 'LB00316C.JPG',
    size: 'col',
  });
  assert.equal(listing.checks.cn01673.r_picclear, 'yes');
  assert.deepEqual(listing.images, ['a.jpg']);
  const same = listing.pics.map((p) => ({ ...p.fields }));
  assert.equal(picturesExtra(listing, same), undefined);
  assert.equal(picturesExtra(listing, [same[0], { ...same[1], caption: '' }]), undefined);
  const edited = [same[0], { ...same[1], scale: '0.8' }];
  assert.deepEqual(picturesExtra(listing, edited), {
    config: 'Default',
    base: 'abc',
    pics: edited,
  });
  assert.equal(picturesExtra(listing, [same[0]]).pics.length, 1, 'a deletion is a change');
  assert.deepEqual(draftPictures(picturesExtra(listing, edited)).pics, edited);
});

test('checklist edits become the pubChecks extra with only the changed pictures', () => {
  assert.equal(pubChecksExtra(listing, listing.checks), undefined);
  const next = { ...listing.checks, lb00316: { ...DEFAULT_CHECKS, fcb_pubusage: 'Clarification' } };
  const ex = pubChecksExtra(listing, next);
  assert.deepEqual(Object.keys(ex.checks), ['lb00316']);
  assert.equal(ex.sharedBase, 's');
  assert.equal(ex.projectBase, 'p');
  assert.equal(draftChecks(ex).lb00316.fcb_pubusage, 'Clarification');
});

test('unsaved changes keep the hashes they were made from; a newer saved list makes them stale', () => {
  const edited = [{ anchor: 'JHN 4.6', src: 'CN01673C.JPG', size: 'span' }];
  const pictures = picturesExtra(listing, edited);
  const checks = pubChecksExtra(listing, {
    cn01673: { ...DEFAULT_CHECKS, r_picclear: 'no' },
  });
  assert.deepEqual(staleDrafts(listing, pictures, checks), { pictures: false, checks: false });
  assert.deepEqual(staleDrafts(listing, undefined, undefined), { pictures: false, checks: false });
  // another program saved the list and picInfo.txt; the listing read again has their hashes
  const newer = { ...listing, base: 'def', sharedBase: 's2' };
  assert.deepEqual(staleDrafts(newer, pictures, checks), { pictures: true, checks: true });
  // a further edit still carries the old hashes, so Save refuses it rather than overwrite theirs
  const from = editBase(newer, pictures, checks);
  assert.equal(picturesExtra(from, [{ ...edited[0], scale: '0.5' }]).base, 'abc');
  assert.equal(pubChecksExtra(from, { cn01673: DEFAULT_CHECKS }).sharedBase, 's');
  assert.equal(editBase(newer, undefined, undefined).base, 'def');
});

test('PTXprint words: every text and list the panel uses was extracted; strings exist', () => {
  for (const id of [
    'l_plAnchor',
    'l_plSize',
    'l_plPgPos',
    'l_plMirror',
    'l_picXetex',
    'btn_plGenerate',
    'col_anchor',
  ])
    assert.ok(glade.text[id]?.label, id);
  assert.equal(glade.text.l_plAnchor.label, 'Anchor ref');
  assert.match(glade.text.btn_plDel.tip, /No confirmation will be asked for!/);
  assert.deepEqual(
    glade.choices.fcb_plSize.map((o) => o.value),
    ['col', 'span', 'page', 'full'],
  );
  const src = readFileSync(
    new URL('../src/panels/pictures/pictures-panel.component.tsx', import.meta.url),
    'utf8',
  );
  const keys = [...new Set([...src.matchAll(/'(pic_[A-Za-z]+)'/g)].map((m) => m[1]))];
  assert.ok(keys.length > 20);
  for (const k of keys) assert.ok(strings[`%ptxprintPt10_${k}%`], k);
});

test('the pictures commands are on the engine allow-list, reading only', () => {
  for (const c of ['listPictures', 'pictureThumb', 'generatePictures', 'refreshCaptions'])
    assert.equal(ENGINE_COMMANDS[c]?.access, 'read', c);
});

test('strings: a USFM marker keeps its backslash (never read as a form feed or other control)', () => {
  const all = JSON.parse(
    readFileSync(new URL('../contributions/localizedStrings.json', import.meta.url), 'utf8'),
  );
  const texts = [
    ...Object.entries(all.localizedStrings.en),
    ...Object.entries(all.metadata).map(([k, v]) => [k, v.notes ?? '']),
  ];
  // Line breaks are wanted (PTXprint's multi-line texts); no other control character is
  // eslint-disable-next-line no-control-regex
  const bad = texts.filter(([, v]) => /[\u0000-\u0009\u000b-\u001f]/.test(v)).map(([k]) => k);
  assert.deepEqual(bad, []);
  assert.match(strings['%ptxprintPt10_pic_noList%'], /the \\fig markers/);
});
