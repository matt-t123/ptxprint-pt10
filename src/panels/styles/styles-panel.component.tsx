import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'platform-bible-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import stylesFile from '../../ptxprint-styles.json';
import { ColourField } from '../../components/setting-control.component';
import { MultilineField } from '../../components/fields/multiline-field.component';
import type { PanelProps } from '../registry';
import {
  actualFontSize,
  addProblem,
  checkNumber,
  controlChanged,
  controlDisabled,
  controlLabel,
  controlValue,
  delProblem,
  filterTree,
  firstMatch,
  identityOf,
  newMarkerCode,
  openGroups,
  resetProblem,
  type StyleControlSpec,
  type StyleIdentity,
  type StyleOp,
  styleOps,
  type StylesListing,
  toStylesListing,
  type StylesSpec,
  type StyleTreeRow,
  type StyleValue,
  withOp,
} from './styles-model';

// Written by scripts/extract-styles.py
// eslint-disable-next-line no-type-assertion/no-type-assertion
const SPEC: StylesSpec = stylesFile as unknown as StylesSpec;
/** Radix Select does not allow an empty value */
const EMPTY = '__empty__';

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}

type Form = { mode: 'add' | 'edit'; marker: string } & StyleIdentity;

/** PTXprint's Styles tab: the style tree on the left, the chosen style's settings on the right */
export function StylesPanel({
  config,
  draft,
  level,
  busy,
  t,
  setExtras,
  engine,
  feedback,
  books,
}: PanelProps) {
  const ops = useMemo(() => styleOps(draft.extras), [draft.extras]);
  const [listing, setListing] = useState<StylesListing>();
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState<string>();
  const [selected, setSelected] = useState('p');
  const [search, setSearch] = useState('');
  const [filterOn, setFilterOn] = useState(false);
  const [inBooks, setInBooks] = useState<Set<string>>();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<Form>();
  // What was typed into a box, shown until the styles are read again with it
  const [typed, setTyped] = useState<Record<string, string>>({});
  const request = useRef(0);

  // The styles as PTXprint sees them with this draft's changes (read again shortly after a change)
  const opsKey = JSON.stringify(ops);
  useEffect(() => {
    const id = request.current + 1;
    request.current = id;
    const timer = setTimeout(
      () => {
        setLoading(true);
        engine('listStyles', { config: config.name, styles: ops })
          .then((res) => {
            if (request.current !== id) return undefined;
            setLoading(false);
            const got = res.ok ? toStylesListing(res) : undefined;
            if (got) {
              setListing(got);
              setReadError(undefined);
              if (got.errors?.length) feedback('warn', got.errors[0]);
            } else setReadError(res.ok ? '' : res.error);
            return undefined;
          })
          .catch((e: unknown) => {
            if (request.current !== id) return;
            setLoading(false);
            setReadError(String(e));
          });
      },
      ops.length ? 400 : 0,
    );
    return () => clearTimeout(timer);
    // ops is read through opsKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.name, opsKey, engine]);

  const booksKey = (books ?? []).join(' ');
  useEffect(() => {
    if (!filterOn) return;
    if (!books?.length) {
      setInBooks(undefined);
      return;
    }
    let live = true;
    engine('markersInBooks', { config: config.name, books })
      .then((res) => {
        if (!live) return undefined;
        if (res.ok) setInBooks(new Set(Array.isArray(res.markers) ? res.markers.map(String) : []));
        else feedback('error', res.error);
        return undefined;
      })
      .catch((e: unknown) => live && feedback('error', String(e)));
    return () => {
      live = false;
    };
    // books is read through booksKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterOn, booksKey, config.name, engine]);

  const byMarker = useMemo(
    () => new Map((listing?.styles ?? []).map((s) => [s.marker, s])),
    [listing],
  );
  const entry = byMarker.get(selected);
  const tree = useMemo(
    () => filterTree(listing?.tree ?? [], search, filterOn ? inBooks : undefined),
    [listing, search, filterOn, inBooks],
  );
  useEffect(() => setTyped({}), [selected, listing]);

  const record = useCallback(
    (op: StyleOp, message?: string) => {
      setExtras('styles', withOp(ops, op));
      if (message) feedback('info', message);
    },
    [ops, setExtras, feedback],
  );

  if (level < SPEC.level) return undefined;
  if (!listing)
    return (
      <p className="tw:text-sm tw:text-muted-foreground" role="status">
        {readError !== undefined
          ? fill(t('styles_readError'), { error: readError || t('styles_noReply') })
          : t('styles_reading')}
      </p>
    );

  const disabledReason = busy ? t('styles_busy') : undefined;
  const marker = entry?.marker ?? selected;
  const toggle = (label: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  const choose = (m: string) => {
    setSelected(m);
    setForm(undefined);
  };

  const renderRows = (rows: readonly StyleTreeRow[], depth: number) => (
    <ul
      className={depth ? 'tw:ms-3' : ''}
      role={depth ? 'group' : 'tree'}
      aria-label={depth ? undefined : t('styles_tree')}
    >
      {rows.map((r) => {
        const key = r.marker ?? `cat:${r.label}`;
        const open = !!(search || (filterOn && depth === 0) || expanded.has(key));
        const st = r.marker ? byMarker.get(r.marker) : undefined;
        return (
          <li
            key={key}
            role="treeitem"
            aria-selected={r.marker === selected}
            aria-expanded={r.children ? open : undefined}
          >
            <div className="tw:flex tw:items-center tw:gap-1">
              {r.children ? (
                <button
                  type="button"
                  className="tw:w-4 tw:text-xs"
                  aria-label={open ? t('styles_collapse') : t('styles_expand')}
                  onClick={() => toggle(key)}
                >
                  {open ? '▾' : '▸'}
                </button>
              ) : (
                <span className="tw:w-4" />
              )}
              {r.marker ? (
                <button
                  type="button"
                  className={`tw:text-start tw:text-sm ${r.marker === selected ? 'tw:bg-accent tw:font-medium' : ''} ${
                    st?.nonpublishable ? 'tw:line-through' : ''
                  } ${st?.changed.length ? 'tw:font-bold' : ''}`}
                  onClick={() => choose(r.marker ?? '')}
                >
                  {r.label}
                </button>
              ) : (
                <button
                  type="button"
                  className="tw:text-sm tw:font-bold tw:text-primary"
                  onClick={() => toggle(key)}
                >
                  {r.label}
                </button>
              )}
            </div>
            {r.children && open && renderRows(r.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  const set = (c: StyleControlSpec, value: StyleValue) =>
    record({ op: 'set', marker, control: c.id, value });

  const renderControl = (c: StyleControlSpec) => {
    if (!entry) return undefined;
    const id = `sty-${c.id}`;
    const value = controlValue(entry, c);
    const changed = controlChanged(entry, c);
    const why = controlDisabled(entry, c, SPEC);
    let whyText = disabledReason;
    if (!whyText && why?.reason === 'paragraph') whyText = t('styles_notForP');
    else if (!whyText && why)
      whyText = fill(t(why.reason === 'superscript' ? 'requiresOff' : 'requiresOn'), {
        label: why.label ?? '',
      });
    const disabled = !!whyText;
    const label = controlLabel(entry, c);
    const labelEl = (
      <span className="tw:flex tw:items-center tw:gap-1">
        <Label
          htmlFor={id}
          title={c.tooltip ?? undefined}
          className={changed ? 'tw:font-bold' : 'tw:font-normal'}
        >
          {label}
        </Label>
        {changed && c.resettable && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="tw:h-5 tw:px-1 tw:text-xs"
            title={t('styles_resetField_tooltip')}
            onClick={() =>
              record(
                { op: 'resetField', marker, control: c.id },
                fill(t('styles_resetField_done'), { label, marker }),
              )
            }
          >
            {t('styles_resetField')}
          </Button>
        )}
      </span>
    );
    let field;
    if (c.kind === 'check')
      field = (
        <span className="tw:flex tw:items-center tw:gap-2">
          <Checkbox
            id={id}
            checked={value === true}
            disabled={disabled}
            title={c.tooltip ?? undefined}
            onCheckedChange={(v) => set(c, v === true)}
          />
          {labelEl}
        </span>
      );
    else if (c.kind === 'number') {
      const text = typed[c.id] ?? String(value);
      const checked = checkNumber(c, text);
      field = (
        <>
          {labelEl}
          <Input
            id={id}
            type="number"
            className="tw:w-28"
            value={text}
            min={c.min}
            max={c.max}
            step={c.step}
            disabled={disabled}
            title={c.tooltip ?? undefined}
            onChange={(e) => {
              setTyped((old) => ({ ...old, [c.id]: e.target.value }));
              const r = checkNumber(c, e.target.value);
              if (r.ok) set(c, r.value);
            }}
          />
          {!checked.ok && (
            <span className="tw:text-xs tw:text-destructive">
              {fill(t('numberRange'), { min: String(checked.min), max: String(checked.max) })}
            </span>
          )}
        </>
      );
    } else if (c.kind === 'colour')
      field = (
        <>
          {labelEl}
          <ColourField
            id={id}
            value={String(value)}
            disabled={disabled}
            strings={{ hint: t('colourHint'), bad: t('colourBad'), swatches: t('colourSwatches') }}
            onChange={(v) => set(c, v)}
          />
        </>
      );
    else if (c.kind === 'list')
      field = (
        <>
          {labelEl}
          <Select
            value={String(value) || EMPTY}
            disabled={disabled}
            onValueChange={(v) => set(c, v === EMPTY ? '' : v)}
          >
            <SelectTrigger id={id} className="tw:w-48" title={c.tooltip ?? undefined}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(c.options ?? []).map((o) => (
                <SelectItem key={o.value} value={o.value || EMPTY}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      );
    else
      field = (
        <>
          {labelEl}
          <Input
            id={id}
            className="tw:w-48"
            value={typed[c.id] ?? String(value)}
            disabled={disabled}
            title={c.tooltip ?? undefined}
            placeholder={c.kind === 'font' ? t('styles_fontPlaceholder') : undefined}
            spellCheck={false}
            onChange={(e) => {
              setTyped((old) => ({ ...old, [c.id]: e.target.value }));
              set(c, e.target.value);
            }}
          />
        </>
      );
    return (
      <div key={c.id} className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        {field}
        {whyText && !busy && <span className="tw:text-xs tw:text-muted-foreground">{whyText}</span>}
      </div>
    );
  };

  const controls = SPEC.controls.filter((c) => c.level <= level);
  const publishable = controls.find((c) => c.key === '_publishable');
  const opened = entry ? openGroups(entry) : new Set<string>();
  const button = (id: string) => SPEC.buttons[id];

  // Add / Edit, in place of PTXprint's dialog
  const formProblem = form?.mode === 'add' ? addProblem(form.marker, listing.styles) : undefined;
  const submitForm = () => {
    if (!form || formProblem) return;
    const fields = {
      name: form.name,
      description: form.description,
      endMarker: form.endMarker,
      type: form.type,
    };
    if (form.mode === 'add') {
      const code = newMarkerCode(form.marker);
      record(
        { op: 'add', marker: code, from: marker, ...fields },
        fill(t('styles_add_done'), { marker: code }),
      );
      setSelected(code);
    } else record({ op: 'edit', marker, ...fields }, fill(t('styles_edit_done'), { marker }));
    setForm(undefined);
  };
  const renderForm = () => {
    if (!form) return undefined;
    const dialogField = (key: string) => SPEC.dialog.find((d) => d.key === key);
    const text = (key: 'name' | 'endMarker', dkey: string) => {
      const d = dialogField(dkey);
      return (
        <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <Label htmlFor={`sty-form-${dkey}`} title={d?.tooltip ?? undefined}>
            {d?.label}
          </Label>
          <Input
            id={`sty-form-${dkey}`}
            className="tw:w-72"
            value={form[key]}
            title={d?.tooltip ?? undefined}
            spellCheck={false}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        </div>
      );
    };
    const mk = dialogField('Marker');
    const ty = dialogField('mrktype');
    const de = dialogField('Description');
    return (
      <section
        className="tw:flex tw:flex-col tw:gap-2 tw:rounded tw:border tw:p-3"
        aria-label={form.mode === 'add' ? t('styles_add_title') : t('styles_edit_title')}
      >
        <p className="tw:text-sm tw:font-medium">
          {form.mode === 'add'
            ? fill(t('styles_add_title'), { marker })
            : fill(t('styles_edit_title'), { marker })}
        </p>
        <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <Label htmlFor="sty-form-Marker" title={mk?.tooltip ?? undefined}>
            {mk?.label}
          </Label>
          <Input
            id="sty-form-Marker"
            className="tw:w-48"
            value={form.mode === 'add' ? form.marker : `\\${marker}`}
            disabled={form.mode !== 'add'}
            title={mk?.tooltip ?? undefined}
            spellCheck={false}
            onChange={(e) => setForm({ ...form, marker: e.target.value })}
          />
          {form.mode !== 'add' && (
            <span className="tw:text-xs tw:text-muted-foreground">{t('styles_markerFixed')}</span>
          )}
          {formProblem && (
            <span className="tw:text-xs tw:text-destructive">
              {fill(t(`styles_add_${formProblem}`), { marker: newMarkerCode(form.marker) })}
            </span>
          )}
        </div>
        {text('endMarker', 'EndMarker')}
        {text('name', 'Name')}
        <div className="tw:flex tw:flex-col tw:gap-1">
          <Label htmlFor="sty-form-Description" title={de?.tooltip ?? undefined}>
            {de?.label}
          </Label>
          <MultilineField
            id="sty-form-Description"
            value={form.description}
            rows={2}
            maxLength={2000}
            onChange={(v) => setForm({ ...form, description: v })}
          />
        </div>
        <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <Label htmlFor="sty-form-type" title={ty?.tooltip ?? undefined}>
            {ty?.label}
          </Label>
          <Select
            value={form.type || EMPTY}
            onValueChange={(v) => setForm({ ...form, type: v === EMPTY ? '' : v })}
          >
            <SelectTrigger id="sty-form-type" className="tw:w-64" title={ty?.tooltip ?? undefined}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EMPTY}>{t('styles_typeNone')}</SelectItem>
              {(ty?.options ?? []).map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="tw:flex tw:gap-2">
          <Button type="button" variant="outline" onClick={() => setForm(undefined)}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            disabled={!!formProblem || busy}
            title={formProblem ? t(`styles_add_${formProblem}`) : undefined}
            aria-describedby={formProblem || busy ? 'ptx-sty-form-why' : undefined}
            onClick={submitForm}
          >
            {form.mode === 'add' ? t('styles_add_button') : t('styles_edit_button')}
          </Button>
        </div>
        {(formProblem || busy) && (
          <span id="ptx-sty-form-why" className="tw:text-xs tw:text-muted-foreground">
            {formProblem
              ? fill(t(`styles_add_${formProblem}`), { marker: newMarkerCode(form.marker) })
              : t('styles_busy')}
          </span>
        )}
      </section>
    );
  };

  const delProb = entry && delProblem(entry);
  const resetProb = entry && resetProblem(entry);
  const delWhy = disabledReason ?? (delProb && t(`styles_del_${delProb}`));
  const resetWhy = disabledReason ?? (resetProb && t(`styles_reset_${resetProb}`));
  const whyId = busy ? 'ptx-sty-busy' : 'ptx-sty-why';
  const actionButton = (
    id: string,
    why: string | undefined,
    onClick: () => void,
    { opens = false, tooltip }: { opens?: boolean; tooltip?: string } = {},
  ) => (
    <span className="tw:flex tw:flex-col">
      <Button
        id={`ptx-${id}`}
        type="button"
        variant="outline"
        size="sm"
        disabled={!!why || !entry}
        title={why ?? tooltip ?? button(id)?.tooltip ?? undefined}
        aria-describedby={why ? whyId : undefined}
        onClick={onClick}
      >
        {`${button(id)?.label ?? ''}${opens ? '…' : ''}`}
      </Button>
    </span>
  );

  return (
    <div className="tw:flex tw:flex-col tw:gap-3 tw:md:flex-row">
      <div className="tw:flex tw:min-w-64 tw:flex-col tw:gap-2 tw:md:w-80">
        <div className="tw:flex tw:items-center tw:gap-2">
          <Label htmlFor="sty-search" title={SPEC.search.tooltip ?? undefined}>
            {SPEC.search.label}
          </Label>
          <Input
            id="sty-search"
            type="search"
            className="tw:w-40"
            value={search}
            title={SPEC.search.tooltip ?? undefined}
            onChange={(e) => {
              setSearch(e.target.value);
              const m = firstMatch(listing.tree, e.target.value);
              if (m) choose(m);
            }}
          />
        </div>
        <div className="tw:flex tw:flex-col tw:gap-1">
          <span className="tw:flex tw:items-center tw:gap-2">
            <Checkbox
              id="sty-filter"
              checked={filterOn}
              disabled={!books?.length}
              title={SPEC.filter.tooltip ?? undefined}
              onCheckedChange={(v) => {
                setFilterOn(v === true);
                feedback('info', v === true ? t('styles_filter_on') : t('styles_filter_off'));
              }}
            />
            <Label htmlFor="sty-filter" title={SPEC.filter.tooltip ?? undefined}>
              {t('styles_filter')}
            </Label>
          </span>
          {!books?.length && (
            <span className="tw:text-xs tw:text-muted-foreground">
              {t('styles_filter_noBooks')}
            </span>
          )}
          {search && !tree.length && (
            <span className="tw:text-xs tw:text-muted-foreground">{t('styles_noMatch')}</span>
          )}
        </div>
        <div className="tw:max-h-[28rem] tw:overflow-auto tw:rounded tw:border tw:p-1">
          {renderRows(tree, 0)}
        </div>
        {loading && (
          <span className="tw:text-xs tw:text-muted-foreground" role="status">
            {t('styles_updating')}
          </span>
        )}
      </div>
      <div className="tw:flex tw:flex-1 tw:flex-col tw:gap-3">
        {busy && (
          <p id="ptx-sty-busy" className="tw:text-xs tw:text-muted-foreground" role="status">
            {t('styles_busy')}
          </p>
        )}
        {entry ? (
          <>
            <div className="tw:flex tw:flex-col tw:gap-1">
              <p className="tw:font-mono tw:text-sm">
                {`\\${entry.marker}`}
                {entry.base.endmarker || entry.sheet.endmarker
                  ? ` … \\${entry.sheet.endmarker ?? entry.base.endmarker}`
                  : ''}
              </p>
              <p className="tw:text-sm">{entry.name}</p>
              {(entry.sheet.description ?? entry.base.description) && (
                <p className="tw:text-xs tw:text-muted-foreground">
                  {entry.sheet.description ?? entry.base.description}
                </p>
              )}
            </div>
            <div className="tw:flex tw:flex-wrap tw:items-start tw:gap-2">
              {actionButton(
                'btn_styAdd',
                disabledReason,
                () =>
                  setForm({
                    mode: 'add',
                    marker: '',
                    name: '',
                    description: '',
                    endMarker: '',
                    type: identityOf(entry).type,
                  }),
                { opens: true },
              )}
              {/* PTXprint's tooltip warns there is no undo; here a deletion is an unsaved change */}
              {actionButton(
                'btn_styDel',
                delWhy,
                () => {
                  record({ op: 'del', marker }, fill(t('styles_del_done'), { marker }));
                  setSelected('p');
                },
                { tooltip: t('styles_del_tooltip') },
              )}
              {actionButton('btn_styReset', resetWhy, () =>
                record({ op: 'reset', marker }, fill(t('styles_reset_done'), { marker })),
              )}
              {actionButton(
                'btn_styEdit',
                disabledReason,
                () => setForm({ mode: 'edit', marker, ...identityOf(entry) }),
                { opens: true },
              )}
            </div>
            {(delWhy || resetWhy) && !busy && (
              <p id="ptx-sty-why" className="tw:text-xs tw:text-muted-foreground">
                {[delWhy, resetWhy].filter(Boolean).join(' ')}
              </p>
            )}
            {renderForm()}
            {publishable && renderControl(publishable)}
            {actualFontSize(entry, listing) && (
              <p className="tw:text-xs tw:text-muted-foreground">
                {fill(t('styles_actualSize'), { size: actualFontSize(entry, listing) ?? '' })}
              </p>
            )}
            {SPEC.groups.map((g) => (
              <details
                key={`${marker}-${g.id}`}
                open={opened.has(g.id)}
                className="tw:rounded tw:border tw:p-2"
              >
                <summary className="tw:cursor-pointer tw:text-sm tw:font-medium">{g.label}</summary>
                <div className="tw:mt-2 tw:flex tw:flex-col tw:gap-2">
                  {controls.filter((c) => c.group === g.id).map(renderControl)}
                  {g.id === 'ex_stySB' &&
                    SPEC.notBuilt.map((n) => (
                      <p
                        key={n.id}
                        className="tw:text-xs tw:text-muted-foreground"
                        title={n.tooltip ?? undefined}
                      >
                        {`${n.label} ${t('styles_notBuilt')}`}
                      </p>
                    ))}
                </div>
              </details>
            ))}
            <div className="tw:flex tw:flex-wrap tw:gap-3 tw:text-xs tw:text-muted-foreground">
              {SPEC.hoverHelp.map((h) => (
                <span
                  key={h.label}
                  title={h.tooltip ?? undefined}
                  className="tw:underline tw:decoration-dotted"
                >
                  {h.label}
                </span>
              ))}
            </div>
          </>
        ) : (
          <p className="tw:text-sm tw:text-muted-foreground">{t('styles_chooseStyle')}</p>
        )}
      </div>
    </div>
  );
}
