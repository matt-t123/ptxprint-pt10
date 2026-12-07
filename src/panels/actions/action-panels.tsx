import { Checkbox, Input, Label } from 'platform-bible-react';
import { type ReactNode, useState } from 'react';
import {
  checkValue,
  effectiveValue,
  isChecked,
  isLocked,
  plainLabel,
  unmetRequirement,
  type ViewSetting,
} from '../../engine/views-model';
import type { PanelProps } from '../registry';
import {
  ActionButton,
  ActionForm,
  fill,
  requestFields,
  SETTINGS_BY_KEY,
  useAction,
} from './action-ui';
import {
  HYPHEN_CHECK_NAMES,
  HYPHEN_CHECKS,
  HYPHEN_NUMBER_NAMES,
  HYPHEN_NUMBERS,
  hyphenNumberProblem,
  type HyphenOptions,
  hyphenRequest,
  hyphenStart,
  MAGIC_ADJUST,
  type MagicWhich,
  syllableBreaking,
} from './actions-model';

/** Fonts+script › Font configuration: Refresh font list */
export function RefreshFontsPanel({ t, busy, reloadFonts, feedback, setWorking }: PanelProps) {
  const { running, run } = useAction(setWorking, (e) => feedback('error', String(e)));
  if (!reloadFonts) return undefined;
  const label = t('act_fonts_refresh');
  const refresh = () =>
    run('fonts', label, async () => {
      const result = await reloadFonts();
      if (!result.ok) return feedback('warn', result.error);
      if (result.added.length)
        return feedback(
          'info',
          fill(t('act_fonts_added'), { n: result.added.length, fonts: result.added.join(', ') }),
        );
      return feedback('info', fill(t('act_fonts_none'), { n: result.count }));
    });
  return (
    <ActionButton
      id="ptx-act-refreshfonts"
      label={label}
      tip={t('act_fonts_refresh_tip')}
      reason={busy ? t('act_busy') : undefined}
      running={running === 'fonts'}
      onClick={refresh}
    />
  );
}

/** Fonts+script › Use fallback font: Find missing characters (fills Missing characters, unsaved) */
export function MissingCharsPanel({
  t,
  busy,
  config,
  draft,
  engine,
  feedback,
  applyChanges,
  exportChoice,
  setWorking,
}: PanelProps) {
  const { running, run } = useAction(setWorking, (e) => feedback('error', String(e)));
  const books = exportChoice?.books ?? [];
  const chars = SETTINGS_BY_KEY.get('paragraph/missingchars');
  const fallback = SETTINGS_BY_KEY.get('paragraph/ifusefallback');
  const label = t('act_missing');
  const find = () =>
    run('missing', label, async () => {
      const result = await engine('findMissingChars', { ...requestFields(config, draft), books });
      if (!result.ok) return feedback('warn', result.error);
      const missing = Array.isArray(result.missing) ? result.missing.map(String) : [];
      // gtkview.py onFindMissingCharsClicked: the list, and Use fallback font on only if needed
      const settings: Array<[ViewSetting, string]> = [];
      if (chars) settings.push([chars, typeof result.value === 'string' ? result.value : '']);
      if (fallback) settings.push([fallback, missing.length ? 'True' : 'False']);
      applyChanges?.({ settings });
      if (!missing.length) return feedback('info', t('act_missing_none'));
      return feedback(
        'info',
        fill(t('act_missing_found'), {
          font: typeof result.font === 'string' ? result.font : '',
          n: missing.length,
          chars: missing.join(' '),
        }),
        typeof result.codes === 'string' ? result.codes : undefined,
      );
    });
  let reason: string | undefined;
  if (busy) reason = t('act_busy');
  else if (!books.length) reason = t('act_noBooks');
  else if ([chars, fallback].some((s) => s && isLocked(s, config.locked))) reason = t('locked');
  return (
    <ActionButton
      id="ptx-act-missingchars"
      label={label}
      tip={t('act_missing_tip')}
      reason={reason}
      running={running === 'missing'}
      onClick={find}
    />
  );
}

/**
 * Fonts+script › Hyphenation: Create list… with PTXprint's dialog options; PTXprint writes
 * shared/ptxprint/hyphen-<project>.tex into the project straight away
 */
export function HyphenListPanel({
  t,
  busy,
  level,
  config,
  draft,
  engine,
  feedback,
  applyChanges,
  exportChoice,
  setWorking,
}: PanelProps) {
  const [options, setOptions] = useState<HyphenOptions | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const { running, run } = useAction(setWorking, (e) => setError(String(e)));
  const books = exportChoice?.books ?? [];
  const label = t('act_hyph_create');
  // The check boxes start as the dialog has them: saved, then unsaved
  const current = { ...config.values, ...draft.changes };
  // PTXprint turns Add syllable-based… off and greys it unless syllable line breaking is on
  const syllablesOn = syllableBreaking((key) => {
    const setting = SETTINGS_BY_KEY.get(key);
    return (
      !!setting &&
      !unmetRequirement(setting, SETTINGS_BY_KEY, draft.changes, config.values) &&
      isChecked(effectiveValue(setting, draft.changes, config.values))
    );
  });
  const create = (chosen: HyphenOptions) => {
    const bad = hyphenNumberProblem(chosen);
    if (bad) {
      setError(fill(t('act_hyph_number'), { label: t(`act_hyph_${bad.name}`), ...bad }));
      return;
    }
    run('hyphen', label, async () => {
      setError(undefined);
      // The ticks stay as unsaved changes, as PTXprint keeps them in its settings
      const ticks: Array<[ViewSetting, string]> = [];
      HYPHEN_CHECK_NAMES.forEach((name) => {
        const setting = SETTINGS_BY_KEY.get(HYPHEN_CHECKS[name].key);
        const on = name === 'syllables' ? chosen.syllables && syllablesOn : chosen[name];
        if (setting && !isLocked(setting, config.locked)) ticks.push([setting, checkValue(on)]);
      });
      applyChanges?.({ settings: ticks });
      const result = await engine('hyphenList', {
        ...requestFields(config, draft),
        books,
        options: hyphenRequest({
          ...chosen,
          limitBooks: chosen.limitBooks && books.length > 0,
          syllables: chosen.syllables && syllablesOn,
        }),
      });
      if (!result.ok) return setError(result.error);
      setOptions(undefined);
      const note = result.syllablesUnavailable === true ? t('act_hyph_noSyllables') : '';
      if (result.unchanged === true)
        return feedback('info', t('act_hyph_unchanged'), note || undefined);
      const detail = [typeof result.message === 'string' ? result.message : '', note]
        .filter(Boolean)
        .join(' ');
      return feedback(
        result.written === true ? 'info' : 'warn',
        typeof result.title === 'string' ? result.title : label,
        detail || undefined,
      );
    });
  };
  const checkLabel = (name: (typeof HYPHEN_CHECK_NAMES)[number]): ReactNode =>
    name === 'limitBooks'
      ? `${t('act_hyph_limitBooks')} ${books.join(' ') || t('act_hyph_noBooks')}`
      : t(`act_hyph_${name}`);
  return (
    <div className="tw:flex tw:flex-col tw:gap-2">
      {!options && (
        <ActionButton
          id="ptx-act-hyphenlist"
          label={label}
          tip={t('act_hyph_create_tip')}
          reason={busy ? t('act_busy') : undefined}
          onClick={() => {
            setError(undefined);
            setOptions(hyphenStart(current));
          }}
        />
      )}
      {options && (
        <ActionForm
          id="ptx-act-hyphenlist-form"
          title={t('act_hyph_when')}
          error={error}
          cancelLabel={t('act_cancel')}
          confirmLabel={t('act_hyph_confirm')}
          running={running === 'hyphen'}
          reason={busy && running !== 'hyphen' ? t('act_busy') : undefined}
          onCancel={() => setOptions(undefined)}
          onConfirm={() => create(options)}
        >
          {HYPHEN_CHECK_NAMES.map((name) => {
            const off = name === 'syllables' && !syllablesOn;
            return (
              <span
                key={name}
                className="tw:inline-flex tw:flex-wrap tw:items-center tw:gap-2"
                title={t(`act_hyph_${name}_tip`)}
              >
                <Checkbox
                  id={`ptx-hyph-${name}`}
                  checked={options[name] && !off && (name !== 'limitBooks' || books.length > 0)}
                  disabled={running === 'hyphen' || off || (name === 'limitBooks' && !books.length)}
                  aria-describedby={off ? 'ptx-hyph-syllables-why' : undefined}
                  onCheckedChange={(v) => setOptions({ ...options, [name]: v === true })}
                />
                <Label htmlFor={`ptx-hyph-${name}`}>{checkLabel(name)}</Label>
                {off && (
                  <span id="ptx-hyph-syllables-why" className="tw:text-sm tw:text-muted-foreground">
                    {t('act_hyph_syllablesWhy')}
                  </span>
                )}
              </span>
            );
          })}
          {level >= 5 && (
            <details>
              <summary className="tw:cursor-pointer">{t('act_hyph_advanced')}</summary>
              <div className="tw:mt-2 tw:flex tw:flex-wrap tw:gap-3">
                {HYPHEN_NUMBER_NAMES.map((name) => (
                  <span
                    key={name}
                    className="tw:inline-flex tw:items-center tw:gap-2"
                    title={t(`act_hyph_${name}_tip`)}
                  >
                    <Label htmlFor={`ptx-hyph-${name}`}>{t(`act_hyph_${name}`)}</Label>
                    <Input
                      id={`ptx-hyph-${name}`}
                      className="tw:w-20"
                      type="number"
                      min={HYPHEN_NUMBERS[name].min}
                      max={HYPHEN_NUMBERS[name].max}
                      step={1}
                      value={options[name]}
                      disabled={running === 'hyphen'}
                      onChange={(e) => setOptions({ ...options, [name]: e.target.value })}
                    />
                  </span>
                ))}
              </div>
            </details>
          )}
          <span className="tw:text-sm tw:text-muted-foreground">{t('act_hyph_ask')}</span>
        </ActionForm>
      )}
    </div>
  );
}

function stringsIn(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );
}

/** Layout: PTXprint's magic adjust buttons (line spacing in Page setup; top and bottom in Margins) */
function MagicAdjust({
  buttons,
  t,
  busy,
  config,
  draft,
  engine,
  feedback,
  applyChanges,
  setWorking,
  settingReason,
}: PanelProps & { buttons: readonly MagicWhich[] }) {
  const { running, run } = useAction(setWorking, (e) => feedback('error', String(e)));
  const adjust = (which: MagicWhich, target: ViewSetting | undefined) =>
    run(which, t(`act_magic_${which}`), async () => {
      const result = await engine('magicAdjust', { ...requestFields(config, draft), which });
      if (!result.ok) return feedback('warn', result.error);
      const lines = typeof result.lines === 'number' ? String(result.lines) : '';
      if (result.changed !== true || !target || typeof result.value !== 'string')
        return feedback('info', fill(t('act_magic_none'), { lines }));
      // Lock ratio moves the font size with the line spacing (PTXprint's onBaseLineSpacingChanged)
      const settings: Array<[ViewSetting, string]> = [[target, result.value]];
      const notes: string[] = [];
      Object.entries(stringsIn(result.also)).forEach(([key, value]) => {
        const also = SETTINGS_BY_KEY.get(key);
        if (!also || isLocked(also, config.locked)) return;
        settings.push([also, value]);
        notes.push(fill(t('act_magic_alsoSet'), { label: plainLabel(also.label), value }));
      });
      applyChanges?.({ settings });
      return feedback(
        'info',
        fill(t('act_magic_set'), { label: plainLabel(target.label), value: result.value }),
        notes.join(' ') || undefined,
      );
    });
  return (
    <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
      {buttons.map((which) => {
        const target = SETTINGS_BY_KEY.get(MAGIC_ADJUST[which].key);
        const reason = busy ? t('act_busy') : target && settingReason?.(target);
        return (
          <ActionButton
            key={which}
            id={`ptx-act-${MAGIC_ADJUST[which].id}`}
            label={t(`act_magic_${which}`)}
            tip={t(`act_magic_${which}_tip`)}
            reason={reason}
            running={running === which}
            onClick={() => adjust(which, target)}
          />
        );
      })}
    </div>
  );
}
export function MagicSpacingPanel(props: PanelProps) {
  return <MagicAdjust {...props} buttons={['spacing']} />;
}
export function MagicMarginsPanel(props: PanelProps) {
  return <MagicAdjust {...props} buttons={['top', 'bottom']} />;
}

/** Finishing › Compare PDFs: not available (PTXprint compares PDFs with Poppler, not bundled) */
export function ComparePanel({ t }: PanelProps) {
  return (
    <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
      <Checkbox
        id="ptx-act-compare"
        disabled
        checked={false}
        aria-describedby="ptx-act-compare-why"
      />
      <Label htmlFor="ptx-act-compare">{t('act_compare')}</Label>
      <span id="ptx-act-compare-why" className="tw:text-sm tw:text-muted-foreground">
        {t('act_compare_why')}
      </span>
    </div>
  );
}
