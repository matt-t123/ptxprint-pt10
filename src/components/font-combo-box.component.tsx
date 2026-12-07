import { ComboBox, type ComboBoxGroup, Label } from 'platform-bible-react';
import { useMemo } from 'react';
import type { FontGroups } from '../engine/panel-model';

type Option = { value: string; label: string; secondaryLabel?: string };

/**
 * Body text (regular): type to filter ~200 installed fonts, split into the fonts that have every
 * letter of the chosen books and the others (with how many letters they lack).
 */
export function FontComboBox({
  id,
  label,
  tooltip,
  value,
  fonts,
  notInstalled,
  groups,
  groupLabels,
  onChange,
  disabled,
  placeholder,
  searchPlaceholder,
  emptyMessage,
}: {
  id: string;
  label: string;
  tooltip?: string;
  /** The font in use: the unsaved choice, else the saved one; none when the project has no font */
  value: string | undefined;
  /** Installed fonts plus any font in use that is not installed, alphabetised */
  fonts: string[];
  /** Fonts in the list that are not installed on this computer, with the words that say so */
  notInstalled: { fonts: string[]; label: string };
  /** Fonts split by whether they have the text's letters; a plain list while that is unknown */
  groups?: FontGroups;
  groupLabels: { covering: string; other: string; missing: (count: number) => string };
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
}) {
  const options = useMemo<Option[] | ComboBoxGroup<Option>[]>(() => {
    const missing = new Set(notInstalled.fonts.map((f) => f.toLowerCase()));
    const plain = (name: string): Option =>
      missing.has(name.toLowerCase())
        ? { value: name, label: name, secondaryLabel: notInstalled.label }
        : { value: name, label: name };
    if (!groups) return fonts.map(plain);
    const listed = new Set([...groups.covering, ...groups.other.map((f) => f.name)]);
    return [
      { groupHeading: groupLabels.covering, options: groups.covering.map(plain) },
      {
        groupHeading: groupLabels.other,
        options: [
          ...groups.other.map((f) =>
            f.missing
              ? { value: f.name, label: f.name, secondaryLabel: groupLabels.missing(f.missing) }
              : plain(f.name),
          ),
          // A font in use that the coverage check did not see (e.g. not installed)
          ...fonts.filter((f) => !listed.has(f)).map(plain),
        ],
      },
    ].filter((group) => group.options.length > 0);
  }, [fonts, groups, groupLabels, notInstalled]);
  const flat = useMemo(
    () =>
      options.flatMap((entry): Option[] =>
        'groupHeading' in entry ? [...entry.options] : [entry],
      ),
    [options],
  );
  const selected = value
    ? flat.find((o) => o.value.toLowerCase() === value.toLowerCase())
    : undefined;
  return (
    <div className="tw:flex tw:flex-col tw:gap-1" title={tooltip}>
      <Label htmlFor={id}>{label}</Label>
      <ComboBox<Option>
        id={id}
        options={options}
        value={selected}
        onChange={(option) => onChange(option.value)}
        buttonPlaceholder={placeholder}
        textPlaceholder={searchPlaceholder}
        commandEmptyMessage={emptyMessage}
        buttonClassName="tw:w-full tw:justify-between tw:font-normal"
        // Keep the list inside the space Radix says is available
        popoverContentClassName="tw:w-[var(--radix-popover-trigger-width)] tw:[&_[cmdk-list]]:max-h-[max(8rem,calc(var(--radix-popover-content-available-height)-3.5rem))]"
        isDisabled={disabled}
      />
    </div>
  );
}
