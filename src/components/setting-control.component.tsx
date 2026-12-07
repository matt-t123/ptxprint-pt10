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
  Switch,
} from 'platform-bible-react';
import { type ReactNode, useEffect, useState } from 'react';
import {
  checkValue,
  colourHex,
  colourText,
  colourToRecord,
  isChecked,
  parseColour,
  type ViewOption,
  type ViewSetting,
  visibleOptions,
} from '../engine/views-model';
import { MultilineField } from './fields/multiline-field.component';
import { PathField, type PathSupport } from './fields/path-field.component';

/** Radix Select does not allow an empty value */
const EMPTY = '__empty__';

/** A few colours to pick with one click; any other is typed */
const SWATCHES = [
  '#000000',
  '#3d3846',
  '#77767b',
  '#c0bfbc',
  '#ffffff',
  '#c01c28',
  '#e66100',
  '#f5c211',
  '#26a269',
  '#1c71d8',
  '#1a5fb4',
  '#813d9c',
  '#865e3c',
];

/** The control id of a setting, from PTXprint's widget id */
export function settingControlId(setting: ViewSetting): string {
  return `ptx-set-${setting.id}`;
}

/** A choice's options at the view level, plus the current value if it is not one of them */
function choiceOptions(setting: ViewSetting, level: number, value: string): ViewOption[] {
  const options = visibleOptions(setting, level);
  return options.some((o) => o.value === value)
    ? options
    : [...options, { value, label: value, ptxLabel: value }];
}

/** A number box: a change is recorded only for a number in PTXprint's range; else it says why */
function NumberField({
  id,
  setting,
  value,
  disabled,
  rangeMessage,
  onChange,
}: {
  id: string;
  setting: ViewSetting;
  value: string;
  disabled: boolean;
  rangeMessage: string;
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const n = Number(text);
  const bad =
    text.trim() === '' ||
    !Number.isFinite(n) ||
    (setting.min !== undefined && n < setting.min) ||
    (setting.max !== undefined && n > setting.max);
  return (
    <>
      <Input
        id={id}
        type="number"
        value={text}
        min={setting.min}
        max={setting.max}
        step={setting.step ?? 'any'}
        onChange={(event) => {
          setText(event.target.value);
          const v = Number(event.target.value);
          if (
            event.target.value.trim() !== '' &&
            Number.isFinite(v) &&
            (setting.min === undefined || v >= setting.min) &&
            (setting.max === undefined || v <= setting.max)
          )
            onChange(event.target.value);
        }}
        disabled={disabled}
        className="tw:w-32"
      />
      {bad && !disabled && (
        <span className="tw:text-xs tw:text-muted-foreground">
          {rangeMessage
            .replaceAll('{min}', String(setting.min ?? ''))
            .replaceAll('{max}', String(setting.max ?? ''))}
        </span>
      )}
    </>
  );
}

/**
 * A colour: swatches to click, and a box to type `#rrggbb` or `rgb(r, g, b)`. A change is recorded
 * only for a colour, in PTXprint's form `rgb(r,g,b)`; else it says how to type one. (No `<input
 * type="color">`: in Paratext on Windows it opens a separate window.)
 */
export function ColourField({
  id,
  value,
  disabled,
  strings,
  onChange,
}: {
  id: string;
  value: string;
  disabled: boolean;
  strings: ColourStrings;
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  // What was typed stays while it is the colour recorded (#1c71d8 is not shown as rgb(28,113,216))
  useEffect(() => setText((typed) => colourText(typed, value)), [value]);
  const current = colourHex(value);
  const bad = !parseColour(text);
  const record = (typed: string, leaving: boolean) => {
    const colour = colourToRecord(typed, leaving);
    if (colour && colour !== parseColour(value)) onChange(colour);
  };
  return (
    <>
      <div
        className="tw:flex tw:flex-wrap tw:items-center tw:gap-1"
        role="group"
        aria-label={strings.swatches}
      >
        <span
          aria-hidden
          className="tw:me-1 tw:inline-block tw:h-6 tw:w-10 tw:rounded tw:border"
          style={{ backgroundColor: current ?? 'transparent' }}
        />
        {SWATCHES.map((hex) => (
          <Button
            key={hex}
            type="button"
            variant="outline"
            size="icon"
            title={hex}
            aria-label={hex}
            aria-pressed={current === hex}
            disabled={disabled}
            className={`tw:h-6 tw:w-6 tw:p-0 ${current === hex ? 'tw:ring-2 tw:ring-ring' : ''}`}
            style={{ backgroundColor: hex }}
            onClick={() => onChange(parseColour(hex) ?? hex)}
          />
        ))}
      </div>
      <Input
        id={id}
        type="text"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          record(event.target.value, false);
        }}
        onBlur={(event) => record(event.target.value, true)}
        disabled={disabled}
        className="tw:w-48"
        spellCheck={false}
      />
      {!disabled && (
        <span className="tw:text-xs tw:text-muted-foreground">
          {bad ? strings.bad : strings.hint}
        </span>
      )}
    </>
  );
}

export type ColourStrings = { hint: string; bad: string; swatches: string };

/**
 * One of PTXprint's settings, drawn by its kind with PTXprint's label and tooltip. A setting that
 * is locked, or not used with the other settings as they are, is disabled and says why. Fonts are
 * drawn by the dialog (they need the font list).
 */
export function SettingControl({
  setting,
  value,
  level,
  lockedReason,
  unusedReason,
  disabled,
  rangeMessage = 'Type a number from {min} to {max}.',
  colourStrings = {
    hint: 'Choose a color, or type one as #rrggbb or rgb(r, g, b).',
    bad: 'This is not a color. Type it as #rrggbb or rgb(r, g, b), for example #1c71d8.',
    swatches: 'Colors',
  },
  path,
  action,
  onChange,
}: {
  setting: ViewSetting;
  /** As `ptxprint.cfg` stores it */
  value: string;
  level: number;
  /** Set when the setting is locked in the project's PTXprint settings */
  lockedReason?: string;
  /** Set when PTXprint doesn't use the setting with the others as they are (it disables it) */
  unusedReason?: string;
  disabled?: boolean;
  /** Shown under a number box holding something PTXprint can't take; {min} and {max} are filled */
  rangeMessage?: string;
  colourStrings?: ColourStrings;
  /** For a path: the engine's check and the files offered by name */
  path?: PathSupport;
  /** Drawn under the control, e.g. PTXprint's reset button for it */
  action?: ReactNode;
  onChange: (value: string) => void;
}) {
  const id = settingControlId(setting);
  const why = lockedReason ?? unusedReason;
  const isDisabled = disabled || !!why;
  const reason =
    why || action ? (
      <>
        {why && (
          <span id={`${id}-why`} className="tw:text-xs tw:text-muted-foreground">
            {why}
          </span>
        )}
        {action}
      </>
    ) : undefined;

  if (setting.kind === 'check')
    return (
      <div className="tw:flex tw:flex-col tw:gap-1" title={setting.tooltip}>
        <div className="tw:flex tw:items-center tw:gap-2">
          <Checkbox
            id={id}
            checked={isChecked(value)}
            onCheckedChange={(checked) => onChange(checkValue(checked === true))}
            disabled={isDisabled}
            aria-describedby={why ? `${id}-why` : undefined}
          />
          <Label htmlFor={id}>{setting.label}</Label>
        </div>
        {reason}
      </div>
    );

  // PTXprint's switch: its label for off on the left, for on on the right
  if (setting.kind === 'switch')
    return (
      <div className="tw:flex tw:flex-col tw:gap-1" title={setting.tooltip}>
        <div className="tw:flex tw:items-center tw:gap-2">
          <Label id={`${id}-off`} htmlFor={id}>
            {setting.label}
          </Label>
          <Switch
            id={id}
            aria-labelledby={`${id}-off ${id}-on`}
            checked={isChecked(value)}
            onCheckedChange={(checked) => onChange(checkValue(checked))}
            disabled={isDisabled}
            aria-describedby={why ? `${id}-why` : undefined}
          />
          {setting.onLabel && (
            <Label id={`${id}-on`} htmlFor={id}>
              {setting.onLabel}
            </Label>
          )}
        </div>
        {reason}
      </div>
    );

  if (setting.kind === 'radio')
    return (
      <div className="tw:flex tw:flex-col tw:gap-1" title={setting.tooltip}>
        <Label id={`${id}-label`}>{setting.label}</Label>
        <RadioGroup
          aria-labelledby={`${id}-label`}
          value={value}
          onValueChange={onChange}
          disabled={isDisabled}
          className="tw:flex tw:flex-col tw:gap-1"
        >
          {visibleOptions(setting, level).map((option, index) => (
            <div key={option.value} className="tw:flex tw:items-center tw:gap-2">
              <RadioGroupItem id={`${id}-${index}`} value={option.value} />
              <Label htmlFor={`${id}-${index}`}>{option.label}</Label>
            </div>
          ))}
        </RadioGroup>
        {reason}
      </div>
    );

  if (setting.kind === 'choice')
    return (
      <div className="tw:flex tw:flex-col tw:gap-1" title={setting.tooltip}>
        <Label htmlFor={id}>{setting.label}</Label>
        <Select
          value={value === '' ? EMPTY : value}
          onValueChange={(v) => onChange(v === EMPTY ? '' : v)}
          disabled={isDisabled}
        >
          <SelectTrigger id={id} className="tw:w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choiceOptions(setting, level, value).map((option) => (
              <SelectItem key={option.value || EMPTY} value={option.value || EMPTY}>
                {option.label || ' '}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {reason}
      </div>
    );

  // number, text, text area and colour
  let field;
  if (setting.kind === 'number')
    field = (
      <NumberField
        id={id}
        setting={setting}
        value={value}
        disabled={isDisabled}
        rangeMessage={rangeMessage}
        onChange={onChange}
      />
    );
  else if (setting.kind === 'colour')
    field = (
      <ColourField
        id={id}
        value={value}
        disabled={isDisabled}
        strings={colourStrings}
        onChange={onChange}
      />
    );
  else if (setting.kind === 'multiline')
    field = <MultilineField id={id} value={value} disabled={isDisabled} onChange={onChange} />;
  else if (setting.kind === 'path' && path)
    field = (
      <PathField
        id={id}
        value={value}
        kind={setting.pathKind ?? 'pdf'}
        disabled={isDisabled}
        support={path}
        describedBy={why ? `${id}-why` : undefined}
        onChange={onChange}
      />
    );
  else
    field = (
      <Input
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={isDisabled}
        className="tw:w-full"
      />
    );
  return (
    <div className="tw:flex tw:flex-col tw:gap-1" title={setting.tooltip}>
      <Label htmlFor={id}>{setting.label}</Label>
      {field}
      {reason}
    </div>
  );
}
