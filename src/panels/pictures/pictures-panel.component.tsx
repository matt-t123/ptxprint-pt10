import {
  Button,
  Checkbox,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  Textarea,
} from 'platform-bible-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import viewsSchema from '../../ptxprint-views.json';
import { toViewsSchema, type ViewSetting } from '../../engine/views-model';
import type { PanelProps } from '../registry';
import glade from './pictures-glade.json';
import {
  anchorProblem,
  applyCreditToSeries,
  type CheckValues,
  DEFAULT_CHECKS,
  fieldProblem,
  joinCreditBox,
  joinPgpos,
  mediaState,
  mediaValue,
  mirrorLock,
  newBase,
  newPicture,
  parseCreditBox,
  passesBookFilter,
  passesCheckFilter,
  type PicFields,
  type PictureListing,
  type PositionForm,
  picturesExtra,
  pubChecksExtra,
  draftChecks,
  draftPictures,
  editBase,
  horizChoices,
  linesUsed,
  positionForSize,
  positionForVertical,
  toListing,
  toPics,
  scalePercent,
  scaleValue,
  splitPgpos,
  staleDrafts,
  verticalChoices,
} from './pictures-model';

type GladeText = { label: string; tip: string };
const TEXT: Record<string, GladeText> = glade.text;
const CHOICES: Record<string, { value: string; label: string }[]> = glade.choices;
const label = (id: string) => TEXT[id]?.label ?? id;
const tip = (id: string) => TEXT[id]?.tip || undefined;

/** Radix Select does not allow an empty value */
const EMPTY = '__empty__';

const ALL_SETTINGS: ViewSetting[] = toViewsSchema(viewsSchema).tabs.flatMap((t) =>
  t.groups.flatMap((g) => g.settings),
);
const settingByKey = (key: string) => ALL_SETTINGS.find((s) => s.key === key);

type Thumb = {
  src: string;
  png?: string;
  message?: string;
  found?: boolean;
  mediaDefault?: string;
  mediaLimit?: string;
  copyrightKnown?: boolean;
};

function fill(text: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);
}

function Reason({ children }: { children: ReactNode }) {
  return <span className="tw:text-xs tw:text-muted-foreground">{children}</span>;
}

/** PTXprint's Pictures tab: the picture list, the picture's details and its checklist */
export function PicturesPanel({
  config,
  draft,
  busy,
  t,
  setExtras,
  setSetting,
  engine,
  feedback,
  passwordLockedReason,
}: PanelProps) {
  const [listing, setListing] = useState<PictureListing | undefined>(undefined);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState(0);
  const [preview, setPreview] = useState<'preview' | 'location'>('preview');
  const [thumb, setThumb] = useState<Thumb | undefined>(undefined);
  const [working, setWorking] = useState<'' | 'generate' | 'refresh'>('');
  const [panel, setPanel] = useState<'' | 'generate' | 'add' | 'credit'>('');
  const [genAll, setGenAll] = useState(false);
  const [genProtect, setGenProtect] = useState(false);
  const [genRandom, setGenRandom] = useState(false);
  const [addFile, setAddFile] = useState('');
  const [credit, setCredit] = useState({
    vpos: 'b',
    hpos: 'l',
    rotate: '0',
    box: 'None',
    text: '',
  });
  const [creditAll, setCreditAll] = useState(false);
  const [creditOverwrite, setCreditOverwrite] = useState(false);
  const [checkFilter, setCheckFilter] = useState(0);
  const [checkInvert, setCheckInvert] = useState(false);
  const [tab, setTab] = useState<'details' | 'checklist'>('details');
  const thumbSeq = useRef(0);

  const value = (key: string) =>
    draft.changes[key] ?? config.values[key] ?? settingByKey(key)?.default ?? '';
  const pictureSettings = useMemo(() => {
    const keys = [
      'document/ifinclfigs',
      'document/customfiglocn',
      'document/customfigfolder',
      'document/exclusivefolder',
      'document/imagetypepref',
      'document/picresolution',
    ];
    return Object.fromEntries(
      keys.filter((k) => draft.changes[k] !== undefined).map((k) => [k, draft.changes[k]]),
    );
  }, [draft.changes]);

  // The list as saved: read again for another layout, and after a save (the layout is listed anew)
  useEffect(() => {
    let current = true;
    setListing(undefined);
    setLoadError('');
    (async () => {
      try {
        const r = await engine('listPictures', { config: config.name, settings: pictureSettings });
        if (!current) return;
        if (r.ok) setListing(toListing(r));
        else setLoadError(r.error);
      } catch (e) {
        if (current) setLoadError(String(e));
      }
    })();
    return () => {
      current = false;
    };
    // pictureSettings: only the picture folder settings change what is found
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, engine, JSON.stringify(pictureSettings)]);

  // …and quietly after a run or a save, which may find the files changed by another program
  const [reread, setReread] = useState(0);
  const wasBusy = useRef(busy);
  const configName = useRef(config.name);
  configName.current = config.name;
  useEffect(() => {
    if (wasBusy.current && !busy) setReread((n) => n + 1);
    wasBusy.current = busy;
  }, [busy]);
  useEffect(() => {
    if (!reread) return undefined;
    let current = true;
    const { name } = config;
    (async () => {
      try {
        const r = await engine('listPictures', { config: name, settings: pictureSettings });
        if (current && r.ok && configName.current === name) setListing(toListing(r));
      } catch {
        // the list shown stays
      }
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reread]);

  const picExtra = draftPictures(draft.extras?.pictures);
  const draftCheckValues = useMemo(() => draftChecks(draft.extras?.pubChecks), [draft.extras]);
  const pics: PicFields[] = useMemo(
    () => picExtra?.pics ?? listing?.pics.map((p) => p.fields) ?? [],
    [picExtra, listing],
  );
  const checks: Record<string, CheckValues> = useMemo(
    () => ({ ...(listing?.checks ?? {}), ...draftCheckValues }),
    [listing, draftCheckValues],
  );
  const info = useMemo(() => {
    const m = new Map<string, PictureListing['pics'][number]>();
    listing?.pics.forEach((p) => m.set(p.fields.src ?? '', p));
    return m;
  }, [listing]);

  const books = useMemo(() => {
    if (value('project/bookscope') === 'single') return [value('project/book')].filter(Boolean);
    return value('project/booklist').split(/\s+/).filter(Boolean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.changes, config.values]);
  const activeOnly = value('config/filterpics') === 'True';
  const shown = pics
    .map((p, index) => ({ p, index }))
    .filter(
      ({ p }) =>
        (!activeOnly || passesBookFilter(p, books)) &&
        passesCheckFilter(checks[newBase(p.src ?? '')], checkFilter, checkInvert),
    );
  const sel: PicFields | undefined = pics[selected];
  const selInfo = sel ? info.get(sel.src ?? '') : undefined;
  const media = sel
    ? mediaState(sel.media, {
        mediaDefault:
          (thumb?.src === sel.src ? thumb.mediaDefault : selInfo?.mediaDefault) ?? 'paw',
        mediaLimit: (thumb?.src === sel.src ? thumb.mediaLimit : selInfo?.mediaLimit) ?? 'paw',
      })
    : undefined;
  const selChecks = sel ? (checks[newBase(sel.src ?? '')] ?? DEFAULT_CHECKS) : DEFAULT_CHECKS;
  const lockedMirror = mirrorLock(selChecks.r_picreverse);
  const cols = value('paper/columns') === 'True' ? 2 : 1;

  // The picture (or its position) beside the form, after the user stops typing
  useEffect(() => {
    if (!sel) {
      setThumb(undefined);
      return undefined;
    }
    thumbSeq.current += 1;
    const seq = thumbSeq.current;
    const timer = setTimeout(async () => {
      const request =
        preview === 'location'
          ? {
              location: {
                cols,
                size: sel.size ?? 'col',
                pgpos: sel.pgpos ?? '',
                print: mediaState(sel.media, { mediaDefault: 'paw', mediaLimit: 'paw' }).p.checked,
              },
            }
          : { config: config.name, src: sel.src ?? '', size: 240, settings: pictureSettings };
      if (preview === 'preview' && !sel.src) {
        setThumb({ src: '', message: t('pic_noFile') });
        return;
      }
      try {
        const r = await engine('pictureThumb', request);
        if (seq !== thumbSeq.current) return;
        if (!r.ok) setThumb({ src: sel.src ?? '', message: r.error });
        else
          setThumb({
            src: sel.src ?? '',
            png: typeof r.pngBase64 === 'string' ? r.pngBase64 : undefined,
            message: typeof r.message === 'string' ? r.message : undefined,
            found: r.found !== false,
            mediaDefault: typeof r.mediaDefault === 'string' ? r.mediaDefault : undefined,
            mediaLimit: typeof r.mediaLimit === 'string' ? r.mediaLimit : undefined,
            copyrightKnown: r.copyrightKnown === true,
          });
      } catch (e) {
        if (seq === thumbSeq.current) setThumb({ src: sel.src ?? '', message: String(e) });
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.src, sel?.size, sel?.pgpos, sel?.media, preview, cols, config.name]);

  if (loadError)
    return (
      <div id="ptx-pictures" className="tw:text-sm tw:text-destructive">
        {fill(t('pic_loadError'), { error: loadError })}
      </div>
    );
  if (!listing)
    return (
      <div id="ptx-pictures" className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
        <Spinner className="tw:size-4" /> {t('pic_loading')}
      </div>
    );

  const madeFrom = editBase(listing, draft.extras?.pictures, draft.extras?.pubChecks);
  const stale = staleDrafts(listing, draft.extras?.pictures, draft.extras?.pubChecks);
  const setPics = (next: PicFields[]) => setExtras('pictures', picturesExtra(madeFrom, next));
  const setField = (key: string, v: string) => {
    if (!sel) return;
    const next = pics.slice();
    const p = { ...sel };
    if (v === '') delete p[key];
    else p[key] = v;
    next[selected] = p;
    setPics(next);
  };
  const setChecks = (vals: Partial<CheckValues>, also?: Record<string, CheckValues>) => {
    if (!sel?.src) return;
    const base = newBase(sel.src);
    const next = { ...(also ?? checks), [base]: { ...selChecks, ...vals } };
    setExtras('pubChecks', pubChecksExtra(madeFrom, next));
  };

  const disabledReason = busy ? t('pic_busy') : '';
  const pos = splitPgpos(sel?.pgpos, sel?.size);
  const setPos = (form: PositionForm) => setField('pgpos', joinPgpos(form));
  const choiceLabel = (key: string, v: string) =>
    CHOICES[key]?.find((o) => o.value === v)?.label ?? v;
  const verticalOptions = verticalChoices(sel?.size).map((v) => ({
    value: v,
    // a page size's Pt, Pc, Pb: Top, Center, Bottom
    label: v.length === 2 ? choiceLabel('fcb_plCreditVpos', v[1]) : choiceLabel('fcb_plPgPos', v),
  }));
  const horizOptions = horizChoices(sel?.size, pos.vertical).map((v) => ({
    value: v,
    label: choiceLabel('fcb_plHoriz', v),
  }));
  const copyrightAuto =
    !!sel && (thumb?.src === sel.src ? thumb.copyrightKnown : selInfo?.copyrightKnown) === true;

  const runGenerate = async (all: boolean) => {
    setWorking('generate');
    try {
      const r = await engine('generatePictures', {
        config: config.name,
        books,
        all,
        protect: genProtect,
        random: genRandom,
        settings: draft.changes,
        ...(picExtra ? { pics } : {}),
      });
      if (!r.ok) feedback('error', r.error);
      else {
        const next = toPics(r.pics);
        setPics(next);
        setSelected(0);
        setPanel('');
        if (all && activeOnly) {
          const s = settingByKey('config/filterpics');
          if (s) setSetting(s, 'False');
        }
        feedback(
          'info',
          fill(t('pic_generated'), {
            count: next.length,
            books: Array.isArray(r.books) ? r.books.join(' ') : '',
          }),
        );
      }
    } catch (e) {
      feedback('error', fill(t('pic_loadError'), { error: String(e) }));
    } finally {
      setWorking('');
    }
  };
  const runRefresh = async () => {
    setWorking('refresh');
    try {
      const r = await engine('refreshCaptions', {
        config: config.name,
        settings: draft.changes,
        ...(picExtra ? { pics } : {}),
      });
      if (!r.ok) feedback('error', r.error);
      else {
        setPics(toPics(r.pics));
        let msg = fill(t('pic_refreshed'), { count: Number(r.updated ?? 0) });
        if (Number(r.missing ?? 0))
          msg += ` ${fill(t('pic_refreshMissing'), { count: Number(r.missing) })}`;
        feedback('info', msg);
      }
    } catch (e) {
      feedback('error', fill(t('pic_loadError'), { error: String(e) }));
    } finally {
      setWorking('');
    }
  };
  const anyBusy = busy || working !== '';
  let busyReason = '';
  if (busy) busyReason = t('pic_busy');
  else if (working) busyReason = t('pic_working');

  const select = (
    id: string,
    key: string,
    current: string,
    onChange: (v: string) => void,
    disabled = false,
    options: { value: string; label: string }[] = CHOICES[key] ?? [],
  ) => (
    <Select
      value={current === '' ? EMPTY : current}
      onValueChange={(v) => onChange(v === EMPTY ? '' : v)}
      disabled={disabled || anyBusy}
    >
      <SelectTrigger id={id} className="tw:w-48" title={tip(key)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value === '' ? EMPTY : o.value}>
            {o.label}
          </SelectItem>
        ))}
        {current !== '' && !options.some((o) => o.value === current) && (
          <SelectItem value={current}>{current}</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
  const textField = (id: string, labelId: string, key: string, tipId?: string) => {
    const v = sel?.[key] ?? '';
    return (
      <div className="tw:flex tw:flex-col tw:gap-1">
        <Label htmlFor={id} title={tip(labelId)}>
          {label(labelId)}
        </Label>
        <Input
          id={id}
          value={v}
          title={tip(tipId ?? labelId)}
          disabled={!sel || anyBusy}
          onChange={(e) => setField(key, e.target.value)}
        />
        {fieldProblem(v) && (
          <span className="tw:text-xs tw:text-destructive">{t('pic_oneLine')}</span>
        )}
      </div>
    );
  };
  const radios = (id: string, key: keyof CheckValues, options: string[]) => (
    <RadioGroup
      value={String(selChecks[key])}
      onValueChange={(v) => {
        const vals: Partial<CheckValues> = { [key]: v };
        setChecks(vals);
        if (key === 'r_picreverse') {
          const lock = mirrorLock(v);
          if (lock !== undefined) setField('mirror', lock);
        }
      }}
      disabled={!sel?.src || anyBusy}
      className="tw:flex tw:flex-row tw:gap-3"
    >
      {options.map((o) => (
        <div key={o} className="tw:flex tw:items-center tw:gap-1">
          <RadioGroupItem id={`${id}-${o}`} value={o} />
          <Label htmlFor={`${id}-${o}`} title={tip(`${String(key)}_${o}`)}>
            {label(`${String(key)}_${o}`)}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );

  return (
    <div id="ptx-pictures" className="tw:flex tw:flex-col tw:gap-3 tw:text-sm">
      {!listing.includePictures && value('document/ifinclfigs') !== 'True' && (
        <Reason>{t('pic_picturesOff')}</Reason>
      )}
      {(stale.pictures || stale.checks) && (
        <div id="ptx-pic-stale" className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <span className="tw:text-destructive">{t('pic_stale')}</span>
          <Button
            id="ptx-pic-use-saved"
            variant="outline"
            size="sm"
            disabled={anyBusy}
            onClick={() => {
              if (stale.pictures) setExtras('pictures', undefined);
              if (stale.checks) setExtras('pubChecks', undefined);
              feedback('info', t('pic_usedSaved'));
            }}
          >
            {t('pic_useSaved')}
          </Button>
        </div>
      )}
      {/* Buttons above the list, as in PTXprint */}
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <Button
          id="ptx-pic-generate"
          variant="outline"
          title={passwordLockedReason ?? tip('btn_plGenerate')}
          disabled={anyBusy || !!passwordLockedReason}
          onClick={() => {
            if (!listing.exists && !picExtra) runGenerate(true);
            else setPanel(panel === 'generate' ? '' : 'generate');
          }}
        >
          {label('btn_plGenerate').replace('...', '…')}
        </Button>
        <Button
          id="ptx-pic-add"
          variant="outline"
          title={passwordLockedReason ?? tip('btn_plAdd')}
          disabled={anyBusy || !!passwordLockedReason}
          onClick={() => setPanel(panel === 'add' ? '' : 'add')}
        >
          {/* it opens the picture file box, as PTXprint's opens a file chooser */}
          {`${label('btn_plAdd')}…`}
        </Button>
        <Button
          id="ptx-pic-del"
          variant="outline"
          title={passwordLockedReason ?? tip('btn_plDel')}
          disabled={anyBusy || !sel || !!passwordLockedReason}
          onClick={() => {
            if (!sel) return;
            const next = pics.filter((_, i) => i !== selected);
            setPics(next);
            setSelected(Math.min(selected, next.length - 1));
            feedback('info', fill(t('pic_deleted'), { anchor: sel.anchor || '?' }));
          }}
        >
          {label('btn_plDel')}
        </Button>
        <Button
          id="ptx-pic-refresh"
          variant="outline"
          title={tip('btn_refreshCaptions')}
          disabled={anyBusy || pics.length === 0}
          onClick={runRefresh}
        >
          {label('btn_refreshCaptions')}
        </Button>
        {working && <Spinner className="tw:size-4" />}
        {(anyBusy || !sel || pics.length === 0) && (
          <Reason>
            {busyReason || (pics.length === 0 ? t('pic_emptyReason') : t('pic_noSelection'))}
          </Reason>
        )}
      </div>
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        {(
          [
            'btn_addMaps2',
            'btn_editMaps2',
            'btn_getPictures',
            'btn_requestIllustrations',
            'btn_requestPermission',
          ] as const
        ).map((id) => (
          <Button
            key={id}
            id={`ptx-pic-${id}`}
            variant="outline"
            size="sm"
            disabled
            title={tip(id)}
          >
            {label(id).trim().replace('...', '…')}
          </Button>
        ))}
        <Reason>{t('pic_notBuilt')}</Reason>
      </div>

      {panel === 'generate' && (
        <div
          id="ptx-pic-generate-panel"
          className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
        >
          <strong>{label('l_picListWarn1')}</strong>
          <span>{label('l_picListWarn2')}</span>
          <RadioGroup
            value={genAll ? 'all' : 'selected'}
            onValueChange={(v) => setGenAll(v === 'all')}
            className="tw:flex tw:flex-col tw:gap-1"
          >
            <div className="tw:flex tw:items-center tw:gap-1">
              <RadioGroupItem
                id="ptx-pic-gen-selected"
                value="selected"
                disabled={books.length === 0}
              />
              <Label htmlFor="ptx-pic-gen-selected" title={tip('r_generate_selected')}>
                {label('r_generate_selected')}: {books.join(' ') || t('pic_noBooks')}
              </Label>
            </div>
            <div className="tw:flex tw:items-center tw:gap-1">
              <RadioGroupItem id="ptx-pic-gen-all" value="all" />
              <Label htmlFor="ptx-pic-gen-all" title={tip('r_generate_all')}>
                {label('r_generate_all')}
              </Label>
            </div>
          </RadioGroup>
          <span className="tw:font-medium">{label('l_whenGenerating')}</span>
          <div className="tw:flex tw:items-center tw:gap-1">
            <Checkbox
              id="ptx-pic-gen-random"
              checked={genRandom}
              onCheckedChange={(c) => setGenRandom(c === true)}
            />
            <Label htmlFor="ptx-pic-gen-random" title={tip('c_randomPicPosn')}>
              {label('c_randomPicPosn')}
            </Label>
          </div>
          <div className="tw:flex tw:items-center tw:gap-1">
            <Checkbox
              id="ptx-pic-gen-protect"
              checked={genProtect}
              onCheckedChange={(c) => setGenProtect(c === true)}
            />
            <Label htmlFor="ptx-pic-gen-protect" title={tip('c_protectPicList')}>
              {label('c_protectPicList')}
            </Label>
          </div>
          <div className="tw:flex tw:items-center tw:gap-2">
            <Button
              id="ptx-pic-gen-cancel"
              variant="outline"
              onClick={() => setPanel('')}
              disabled={working !== ''}
            >
              {t('pic_cancel')}
            </Button>
            <span className="tw:flex-1" />
            {!genAll && books.length === 0 && <Reason>{t('pic_noBooks')}</Reason>}
            <Button
              id="ptx-pic-gen-ok"
              onClick={() => runGenerate(genAll)}
              disabled={anyBusy || (!genAll && books.length === 0)}
            >
              {t('pic_generate')}
            </Button>
          </div>
        </div>
      )}

      {panel === 'add' && (
        <div
          id="ptx-pic-add-panel"
          className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
        >
          <Label htmlFor="ptx-pic-add-file">{t('pic_addFile')}</Label>
          <Input
            id="ptx-pic-add-file"
            list="ptx-pic-images"
            value={addFile}
            onChange={(e) => setAddFile(e.target.value)}
            placeholder={t('pic_addPlaceholder')}
          />
          <datalist id="ptx-pic-images">
            {listing.images.map((n) => (
              <option key={n} value={n} aria-label={n} />
            ))}
          </datalist>
          <div className="tw:flex tw:items-center tw:gap-2">
            <Button id="ptx-pic-add-cancel" variant="outline" onClick={() => setPanel('')}>
              {t('pic_cancel')}
            </Button>
            <span className="tw:flex-1" />
            {(!addFile.trim() || fieldProblem(addFile)) && <Reason>{t('pic_addNeedsFile')}</Reason>}
            <Button
              id="ptx-pic-add-ok"
              disabled={anyBusy || !addFile.trim() || fieldProblem(addFile)}
              onClick={() => {
                const next = [...pics, newPicture(sel, addFile.trim())];
                setPics(next);
                setSelected(next.length - 1);
                setPanel('');
                setAddFile('');
                setTab('details');
                feedback('info', t('pic_added'));
              }}
            >
              {t('pic_addPicture')}
            </Button>
          </div>
        </div>
      )}

      {/* The list */}
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <Label htmlFor="ptx-pic-filter" title={tip('fcb_chklstFilter')}>
          {label('l_chklstFilter')}
        </Label>
        <Select value={String(checkFilter)} onValueChange={(v) => setCheckFilter(Number(v))}>
          <SelectTrigger id="ptx-pic-filter" className="tw:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHOICES.fcb_chklstFilter.map((o, i) => (
              <SelectItem key={o.value} value={String(i)}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Checkbox
          id="ptx-pic-invert"
          checked={checkInvert}
          onCheckedChange={(c) => setCheckInvert(c === true)}
        />
        <Label htmlFor="ptx-pic-invert" title={tip('c_picCheckInvFilter')}>
          {label('c_picCheckInvFilter')}
        </Label>
      </div>
      {pics.length === 0 ? (
        <Reason>{listing.exists ? t('pic_emptyList') : t('pic_noList')}</Reason>
      ) : (
        <div className="tw:max-h-64 tw:overflow-auto tw:rounded-md tw:border">
          <table id="ptx-pic-table" className="tw:w-full tw:text-xs">
            <thead>
              <tr>
                {[
                  'col_anchor',
                  'col_caption',
                  'col_file',
                  'col_frame',
                  'col_scale',
                  'col_posn',
                  'col_ref',
                  'col_desc',
                  'col_copy',
                  'col_mirror',
                  'col_media',
                ].map((c) => (
                  <th key={c} className="tw:px-1 tw:text-start">
                    {label(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ p, index }, position) => {
                const meta = info.get(p.src ?? '');
                const missing = meta ? !meta.found : false;
                return (
                  <tr
                    key={index}
                    aria-selected={index === selected}
                    tabIndex={0}
                    onClick={() => setSelected(index)}
                    onKeyDown={(event) => {
                      // Keyboard selection: Enter or Space picks the row, the arrows move to the next one
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelected(index);
                        return;
                      }
                      const step =
                        event.key === 'ArrowDown' ? 1 : -(event.key === 'ArrowUp' ? 1 : 0);
                      const other = step ? shown[position + step] : undefined;
                      if (!other) return;
                      event.preventDefault();
                      setSelected(other.index);
                      const row =
                        step > 0
                          ? event.currentTarget.nextElementSibling
                          : event.currentTarget.previousElementSibling;
                      if (row instanceof HTMLElement) row.focus();
                    }}
                    className={`tw:cursor-pointer ${index === selected ? 'tw:bg-accent' : ''} ${missing ? 'tw:text-muted-foreground' : ''}`}
                    title={missing ? t('pic_missingFile') : undefined}
                  >
                    <td className="tw:px-1">{p.anchor}</td>
                    <td className="tw:px-1">{p.caption}</td>
                    <td className="tw:px-1">{p.src}</td>
                    <td className="tw:px-1">{p.size}</td>
                    <td className="tw:px-1">{scalePercent(p.scale)}</td>
                    <td className="tw:px-1">{p.pgpos}</td>
                    <td className="tw:px-1">{p.ref}</td>
                    <td className="tw:px-1">{p.alt}</td>
                    <td className="tw:px-1">{p.copy}</td>
                    <td className="tw:px-1">{p.mirror}</td>
                    <td className="tw:px-1">{p.media ?? meta?.mediaDefault}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {listing.unreadable.length > 0 && (
        <Reason>{fill(t('pic_unreadable'), { count: listing.unreadable.length })}</Reason>
      )}

      {sel && (
        <div className="tw:flex tw:flex-wrap tw:gap-4">
          {/* Image / Position preview */}
          <div className="tw:flex tw:w-64 tw:flex-col tw:gap-2">
            <RadioGroup
              value={preview}
              onValueChange={(v) => setPreview(v === 'location' ? 'location' : 'preview')}
              className="tw:flex tw:flex-row tw:gap-3"
            >
              {(['preview', 'location'] as const).map((v) => (
                <div key={v} className="tw:flex tw:items-center tw:gap-1">
                  <RadioGroupItem id={`ptx-pic-view-${v}`} value={v} />
                  <Label htmlFor={`ptx-pic-view-${v}`} title={tip(`r_image_${v}`)}>
                    {label(`r_image_${v}`)}
                  </Label>
                </div>
              ))}
            </RadioGroup>
            <div
              id="ptx-pic-thumb"
              className="tw:flex tw:min-h-40 tw:items-center tw:justify-center tw:rounded-md tw:border"
            >
              {thumb?.png ? (
                <img
                  alt={sel.alt || sel.src || ''}
                  src={`data:image/png;base64,${thumb.png}`}
                  className="tw:max-h-60 tw:max-w-full"
                />
              ) : (
                <Reason>{thumb?.message ?? t('pic_loadingThumb')}</Reason>
              )}
            </div>
          </div>

          <div className="tw:flex tw:min-w-80 tw:flex-1 tw:flex-col tw:gap-2">
            <div className="tw:flex tw:gap-2" role="tablist">
              {(['details', 'checklist'] as const).map((v) => (
                <Button
                  key={v}
                  id={`ptx-pic-tab-${v}`}
                  role="tab"
                  aria-selected={tab === v}
                  variant={tab === v ? 'default' : 'outline'}
                  size="sm"
                  title={tip(v === 'details' ? 'lb_details' : 'lb_checklist')}
                  onClick={() => setTab(v)}
                >
                  {label(v === 'details' ? 'lb_details' : 'lb_checklist')}
                </Button>
              ))}
            </div>

            {tab === 'details' && (
              <div className="tw:grid tw:grid-cols-2 tw:gap-2">
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-anchor" title={tip('l_plAnchor')}>
                    {label('l_plAnchor')}
                  </Label>
                  <Input
                    id="ptx-pic-anchor"
                    value={sel.anchor ?? ''}
                    title={tip('t_plAnchor')}
                    disabled={anyBusy}
                    onChange={(e) => setField('anchor', e.target.value)}
                  />
                  {anchorProblem(sel.anchor) && (
                    <span className="tw:text-xs tw:text-destructive">{t('pic_anchorMissing')}</span>
                  )}
                </div>
                {textField('ptx-pic-ref', 'l_plRef', 'ref', 't_plRef')}
                <div className="tw:col-span-2">
                  {textField('ptx-pic-caption', 'l_plCaption', 'caption', 't_plCaption')}
                </div>
                <div className="tw:col-span-2">
                  {textField('ptx-pic-alt', 'l_plAltText', 'alt')}
                </div>
                {textField('ptx-pic-file', 'l_plFilename', 'src', 't_plFilename')}
                {copyrightAuto ? (
                  <div className="tw:flex tw:flex-col tw:gap-1">
                    <Label title={tip('l_plCopyright')}>{label('l_plCopyright')}</Label>
                    <span title={tip('l_autoCopyAttrib')}>{label('l_autoCopyAttrib')}</span>
                  </div>
                ) : (
                  textField('ptx-pic-copy', 'l_plCopyright', 'copy', 't_plCopyright')
                )}
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-scale" title={tip('s_plScale')}>
                    {label('l_plScale')} (%)
                  </Label>
                  <Input
                    id="ptx-pic-scale"
                    type="number"
                    min={5}
                    max={200}
                    step={5}
                    title={tip('s_plScale')}
                    value={scalePercent(sel.scale)}
                    disabled={anyBusy}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n) && n >= 5 && n <= 200)
                        setField('scale', n === 100 ? '' : scaleValue(n));
                    }}
                  />
                </div>
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-size" title={tip('l_plSize')}>
                    {label('l_plSize')}
                  </Label>
                  {select('ptx-pic-size', 'fcb_plSize', sel.size ?? '', (v) => {
                    const p: PicFields = { ...sel, size: v };
                    const pgpos = joinPgpos(positionForSize(v, pos));
                    if (pgpos) p.pgpos = pgpos;
                    else delete p.pgpos;
                    const next = pics.slice();
                    next[selected] = p;
                    setPics(next);
                  })}
                </div>
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-pgpos" title={tip('l_plPgPos')}>
                    {label('l_plPgPos')}
                  </Label>
                  {select(
                    'ptx-pic-pgpos',
                    'fcb_plPgPos',
                    pos.vertical,
                    (v) => setPos(positionForVertical(sel.size, pos, v)),
                    false,
                    verticalOptions,
                  )}
                </div>
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-horiz" title={tip('l_plHoriz')}>
                    {label('l_plHoriz')}
                  </Label>
                  {select(
                    'ptx-pic-horiz',
                    'fcb_plHoriz',
                    pos.horiz,
                    (v) => setPos({ ...pos, horiz: v }),
                    sel.size === 'span',
                    horizOptions,
                  )}
                  {sel.size === 'span' && <Reason>{t('pic_horizSpan')}</Reason>}
                </div>
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-lines" title={tip('l_plOffsetNum')}>
                    {pos.vertical === 'p' ? t('pic_numParagraphs') : label('l_plOffsetNum')}
                  </Label>
                  <Input
                    id="ptx-pic-lines"
                    type="number"
                    min={-24}
                    max={24}
                    step={pos.vertical === 'p' ? 1 : 0.1}
                    title={tip('s_plLines')}
                    value={pos.lines}
                    disabled={anyBusy || !linesUsed(pos.vertical)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n) && n >= -24 && n <= 24)
                        setPos({ ...pos, lines: pos.vertical === 'p' ? Math.trunc(n) : n });
                    }}
                  />
                  {!linesUsed(pos.vertical) && <Reason>{t('pic_linesUnused')}</Reason>}
                </div>
                <div className="tw:flex tw:flex-col tw:gap-1">
                  <Label htmlFor="ptx-pic-mirror" title={tip('l_plMirror')}>
                    {label('l_plMirror')}
                  </Label>
                  {select(
                    'ptx-pic-mirror',
                    'fcb_plMirror',
                    lockedMirror !== undefined ? lockedMirror || 'None' : sel.mirror || 'None',
                    (v) => setField('mirror', v === 'None' ? '' : v),
                    lockedMirror !== undefined,
                  )}
                  {lockedMirror !== undefined && <Reason>{t('pic_mirrorLocked')}</Reason>}
                </div>
                <div className="tw:col-span-2 tw:flex tw:flex-wrap tw:items-center tw:gap-3">
                  <span>{label('l_plMedia')}</span>
                  {media &&
                    (['p', 'a', 'w'] as const).map((c) => {
                      const id = `c_plMedia${c.toUpperCase()}`;
                      return (
                        <div key={c} className="tw:flex tw:items-center tw:gap-1">
                          <Checkbox
                            id={`ptx-pic-media-${c}`}
                            checked={media[c].checked}
                            disabled={!media[c].enabled || anyBusy}
                            onCheckedChange={(on) =>
                              setField(
                                'media',
                                mediaValue({
                                  p: c === 'p' ? on === true : media.p.checked,
                                  a: c === 'a' ? on === true : media.a.checked,
                                  w: c === 'w' ? on === true : media.w.checked,
                                }),
                              )
                            }
                          />
                          <Label htmlFor={`ptx-pic-media-${c}`} title={tip(id)}>
                            {label(id)}
                          </Label>
                        </div>
                      );
                    })}
                  {media && (['p', 'a', 'w'] as const).some((c) => !media[c].enabled) && (
                    <Reason>{t('pic_mediaLimited')}</Reason>
                  )}
                </div>
                <div className="tw:col-span-2">
                  {textField('ptx-pic-xetex', 'l_picXetex', 'x-xetex', 't_picXetex')}
                </div>
                <div className="tw:col-span-2 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                  <Button
                    id="ptx-pic-credit"
                    variant="outline"
                    size="sm"
                    title={tip('btn_overlayCredit')}
                    disabled={anyBusy || !sel.src}
                    onClick={() => {
                      setCredit({
                        ...parseCreditBox(selChecks.t_piccreditbox),
                        text: selChecks.l_piccredit,
                      });
                      setPanel(panel === 'credit' ? '' : 'credit');
                    }}
                  >
                    {label('btn_overlayCredit').replace('...', '…')}
                  </Button>
                  <span title={tip('t_piccreditbox')}>
                    {selChecks.l_piccredit
                      ? `${selChecks.l_piccredit} (${selChecks.t_piccreditbox})`
                      : t('pic_noCredit')}
                  </span>
                  {!sel.src && <Reason>{t('pic_noFile')}</Reason>}
                </div>
              </div>
            )}

            {tab === 'details' && panel === 'credit' && (
              <div
                id="ptx-pic-credit-panel"
                className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-2"
              >
                <strong>{label('dlg_overlayCredit')}</strong>
                <div className="tw:grid tw:grid-cols-2 tw:gap-2">
                  {(
                    [
                      ['l_plCreditVpos', 'fcb_plCreditVpos', 'vpos'],
                      ['l_plCreditHpos', 'fcb_plCreditHpos', 'hpos'],
                      ['l_plCreditRotate', 'fcb_plCreditRotate', 'rotate'],
                      ['l_plCreditBox', 'ecb_plCreditBoxStyle', 'box'],
                    ] as const
                  ).map(([l, c, k]) => (
                    <div key={k} className="tw:flex tw:flex-col tw:gap-1">
                      <Label htmlFor={`ptx-pic-credit-${k}`} title={tip(c)}>
                        {label(l)}
                      </Label>
                      {select(`ptx-pic-credit-${k}`, c, credit[k], (v) =>
                        setCredit({ ...credit, [k]: v }),
                      )}
                    </div>
                  ))}
                  <div className="tw:col-span-2 tw:flex tw:flex-col tw:gap-1">
                    <Label htmlFor="ptx-pic-credit-text" title={tip('l_plCreditText')}>
                      {label('l_plCreditText')}
                    </Label>
                    <Input
                      id="ptx-pic-credit-text"
                      value={credit.text}
                      title={tip('t_plCreditText')}
                      onChange={(e) => setCredit({ ...credit, text: e.target.value })}
                    />
                  </div>
                </div>
                <div className="tw:flex tw:items-center tw:gap-1">
                  <Checkbox
                    id="ptx-pic-credit-all"
                    checked={creditAll}
                    onCheckedChange={(c) => setCreditAll(c === true)}
                  />
                  <Label htmlFor="ptx-pic-credit-all" title={tip('c_plCreditApply2all')}>
                    {label('c_plCreditApply2all')}
                  </Label>
                </div>
                <div className="tw:flex tw:items-center tw:gap-1">
                  <Checkbox
                    id="ptx-pic-credit-overwrite"
                    checked={creditOverwrite}
                    disabled={!creditAll}
                    onCheckedChange={(c) => setCreditOverwrite(c === true)}
                  />
                  <Label htmlFor="ptx-pic-credit-overwrite" title={tip('c_plCreditOverwrite')}>
                    {label('c_plCreditOverwrite')}
                  </Label>
                  {!creditAll && <Reason>{t('pic_overwriteNeedsAll')}</Reason>}
                </div>
                <div className="tw:flex tw:items-center tw:gap-2">
                  <Button id="ptx-pic-credit-cancel" variant="outline" onClick={() => setPanel('')}>
                    {t('pic_cancel')}
                  </Button>
                  <span className="tw:flex-1" />
                  {fieldProblem(credit.text) && <Reason>{t('pic_oneLine')}</Reason>}
                  <Button
                    id="ptx-pic-credit-ok"
                    disabled={anyBusy || fieldProblem(credit.text)}
                    onClick={() => {
                      const box = joinCreditBox(credit);
                      const series = creditAll
                        ? applyCreditToSeries(
                            checks,
                            pics.map((p) => p.src ?? ''),
                            sel.src ?? '',
                            { text: credit.text, box, overwrite: creditOverwrite },
                          )
                        : undefined;
                      setChecks({ t_piccreditbox: box, l_piccredit: credit.text }, series);
                      setPanel('');
                      feedback('info', t(creditAll ? 'pic_creditSetAll' : 'pic_creditSet'));
                    }}
                  >
                    {t('pic_setCredit')}
                  </Button>
                </div>
              </div>
            )}

            {tab === 'checklist' && (
              <div id="ptx-pic-checklist" className="tw:flex tw:flex-col tw:gap-2">
                {!sel.src && <Reason>{t('pic_noFile')}</Reason>}
                <strong title={tip('l_acrossPubs')}>{label('l_acrossPubs')}</strong>
                <Label title={tip('l_pic_clear')}>{label('l_pic_clear')}</Label>
                {radios('ptx-pic-picclear', 'r_picclear', ['yes', 'no', 'unknown'])}
                <Label htmlFor="ptx-pic-picaccept" title={tip('l_picaccept')}>
                  {label('l_picaccept')}
                </Label>
                {select(
                  'ptx-pic-picaccept',
                  'fcb_picaccept',
                  selChecks.fcb_picaccept,
                  (v) => setChecks({ fcb_picaccept: v }),
                  !sel.src,
                )}
                <Label title={tip('l_picreverse')}>{label('l_picreverse')}</Label>
                {radios('ptx-pic-picreverse', 'r_picreverse', ['OK', 'never', 'always'])}
                <strong title={tip('l_inThisPub')}>{label('l_inThisPub')}</strong>
                <Label htmlFor="ptx-pic-pubusage" title={tip('l_pubusage')}>
                  {label('l_pubusage')}
                </Label>
                {select(
                  'ptx-pic-pubusage',
                  'fcb_pubusage',
                  selChecks.fcb_pubusage,
                  (v) => setChecks({ fcb_pubusage: v }),
                  !sel.src,
                )}
                <Label title={tip('l_pubclear')}>{label('l_pubclear')}</Label>
                {radios('ptx-pic-pubclear', 'r_pubclear', ['yes', 'no', 'unchecked'])}
                <Label title={tip('l_pubnoise')}>{label('l_pubnoise')}</Label>
                {radios('ptx-pic-pubnoise', 'r_pubnoise', ['yes', 'no', 'unchecked'])}
                <Label htmlFor="ptx-pic-pubaccept" title={tip('l_pubaccept')}>
                  {label('l_pubaccept')}
                </Label>
                {select(
                  'ptx-pic-pubaccept',
                  'fcb_pubaccept',
                  selChecks.fcb_pubaccept,
                  (v) => setChecks({ fcb_pubaccept: v }),
                  !sel.src,
                )}
                <strong title={tip('l_consultant')}>{label('l_consultant')}</strong>
                <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                  <Checkbox
                    id="ptx-pic-approved"
                    checked={selChecks.c_pubApproved}
                    disabled={!sel.src || anyBusy}
                    title={!sel.src ? t('pic_selectFirst') : undefined}
                    onCheckedChange={(c) => setChecks({ c_pubApproved: c === true })}
                  />
                  <Label htmlFor="ptx-pic-approved">{label('c_pubApproved')}</Label>
                  {radios('ptx-pic-approvescope', 'r_pubapprove', ['scopeAny', 'scopeThis'])}
                </div>
                <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                  <Label htmlFor="ptx-pic-inits">{label('l_pubInits')}</Label>
                  <Input
                    id="ptx-pic-inits"
                    className="tw:w-32"
                    value={selChecks.t_pubInits}
                    disabled={!sel.src || anyBusy}
                    title={!sel.src ? t('pic_selectFirst') : undefined}
                    onChange={(e) => setChecks({ t_pubInits: e.target.value })}
                  />
                  <Input
                    id="ptx-pic-apprdate"
                    className="tw:w-40"
                    value={selChecks.t_pubApprDate}
                    title={!sel.src ? t('pic_selectFirst') : tip('t_pubApprDate')}
                    disabled={!sel.src || anyBusy}
                    onChange={(e) => setChecks({ t_pubApprDate: e.target.value })}
                  />
                </div>
                <Label htmlFor="ptx-pic-notes" title={tip('l_picNotes')}>
                  {label('l_picNotes')}
                </Label>
                <Textarea
                  id="ptx-pic-notes"
                  value={selChecks.txbf_picNotes}
                  disabled={!sel.src || anyBusy}
                  title={!sel.src ? t('pic_selectFirst') : undefined}
                  onChange={(e) => setChecks({ txbf_picNotes: e.target.value })}
                />
                <details>
                  <summary>{label('l_questions')}</summary>
                  <p className="tw:whitespace-pre-line">{tip('l_questions')}</p>
                </details>
              </div>
            )}
          </div>
        </div>
      )}
      {disabledReason && <Reason>{disabledReason}</Reason>}
    </div>
  );
}
