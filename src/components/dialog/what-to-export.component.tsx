import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'platform-bible-react';
import { useRef, useState } from 'react';
import {
  dropdownOf,
  type ExportChoice,
  exportSummary,
  type NameOf,
  PTX_SEPS,
  rangeAlertMessage,
  rangeLiveError,
  rangeText,
  type RefSeps,
  resolveExport,
} from '../../engine/range-model';

/**
 * The What to export row: Book(s) (All books, Several books…, then the project's books in Bible
 * order) and Range (chapters and verses of the chosen book, or PTXprint's own list), with the help
 * line and the live "Exporting …" line under them. The Range is read on Enter or when the box is
 * left.
 */
export function WhatToExport({
  t,
  present,
  nameOf,
  seps = PTX_SEPS,
  picker,
  counts,
  disabled,
  noChaptersBook,
  onChoose,
  onSeveral,
  onInvalid,
  confirmList,
}: {
  t: (key: string) => string;
  /** The project's books in Bible order */
  present: readonly string[];
  nameOf: NameOf;
  /** The project's chapter-verse and verse-range separators (Scripture Reference Settings) */
  seps?: RefSeps;
  picker: ExportChoice;
  counts: Readonly<Record<string, number>>;
  disabled?: boolean;
  /** The one book chosen when PTXprint takes no chapters from it (the Range is off) */
  noChaptersBook?: boolean;
  onChoose: (choice: ExportChoice) => void;
  /** Several books… was chosen: the dialog opens */
  onSeveral: () => void;
  /** The Range can't be used: the message for the alert */
  onInvalid: (message: string) => void;
  /** PTXprint's own check of a list with verses: its message, or undefined when it reads */
  confirmList?: (list: string) => Promise<string | undefined>;
}) {
  const dropdown = dropdownOf(picker, present);
  const shown = rangeText(picker, nameOf, seps);
  /** A string with the project's separators put in */
  const withSeps = (key: string) =>
    t(key).replaceAll('{cv}', seps.cv).replaceAll('{range}', seps.range);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const busyRef = useRef(false);
  const noBooks = present.length === 0;

  let dropdownLabel = t('books_placeholder');
  if (dropdown === 'all') dropdownLabel = t('exportPicker_allBooks');
  else if (dropdown === 'several') dropdownLabel = t('exportPicker_severalLabel');
  else if (dropdown) dropdownLabel = nameOf(dropdown);

  const resolve = (text: string) =>
    resolveExport({ dropdown, text, present, current: picker, nameOf, counts, seps });

  const typed = draft ?? shown;
  let live = '';
  let liveError = false;
  if (checking) live = t('exportPicker_checking');
  else if (typed.trim()) {
    const res = resolve(typed);
    if (res.ok)
      live = t('exportPicker_live').replace(
        '{summary}',
        exportSummary(res.choice, present, { allBooks: t('exportPicker_allBooks'), nameOf, seps }),
      );
    else {
      live = rangeLiveError(res.error, t);
      liveError = true;
    }
  }

  const pick = (value: string) => {
    setDraft(undefined);
    if (value === 'several') onSeveral();
    else if (value === 'all') onChoose({ books: [...present], list: '' });
    else onChoose({ books: [value], list: '' });
  };

  const commit = async () => {
    if (draft === undefined || busyRef.current) return;
    const text = draft.trim();
    if (text === shown) {
      setDraft(undefined);
      return;
    }
    const res = resolve(text);
    if (!res.ok) {
      setDraft(undefined);
      onInvalid(rangeAlertMessage(res.error, t, seps));
      return;
    }
    // Every typed list is confirmed by PTXprint's own parser too (one source of truth for what it accepts)
    if (res.choice.list && confirmList) {
      busyRef.current = true;
      setChecking(true);
      const problem = await confirmList(res.choice.list);
      busyRef.current = false;
      setChecking(false);
      setDraft(undefined);
      if (problem) {
        onInvalid(`${problem}\n\n${t('rangeErr_fix')}`);
        return;
      }
    } else setDraft(undefined);
    onChoose(res.choice);
  };

  return (
    <div
      id="ptx-export-picker"
      className="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:border-b tw:p-2"
      role="group"
      aria-labelledby="ptx-export-picker-label"
    >
      <span id="ptx-export-picker-label" className="tw:font-medium">
        {t('exportPicker_label')}
      </span>
      <Label id="ptx-book-label" htmlFor="ptx-book" className="tw:font-normal">
        {t('exportPicker_books')}
      </Label>
      <Select
        // Empty while Several books is shown, so choosing it again still opens the dialog
        value={dropdown === 'several' ? '' : dropdown}
        onValueChange={pick}
        disabled={disabled || noBooks}
      >
        <SelectTrigger id="ptx-book" className="tw:w-48" aria-labelledby="ptx-book-label">
          <SelectValue placeholder={dropdownLabel}>{dropdownLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {present.length > 1 && (
            <>
              <SelectItem value="all">{t('exportPicker_allBooks')}</SelectItem>
              <SelectItem value="several">{t('exportPicker_severalBooks')}</SelectItem>
            </>
          )}
          {present.map((book) => (
            <SelectItem key={book} value={book}>
              {nameOf(book)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label id="ptx-range-label" htmlFor="ptx-range" className="tw:font-normal">
        {t('exportPicker_range')}
      </Label>
      <Input
        id="ptx-range"
        className="tw:w-56"
        autoComplete="off"
        placeholder={withSeps('exportPicker_rangePlaceholder')}
        title={withSeps('exportPicker_tooltip')}
        aria-labelledby="ptx-range-label"
        aria-describedby={noChaptersBook ? 'ptx-no-chapters' : 'ptx-export-help'}
        aria-invalid={liveError}
        value={typed}
        disabled={disabled || noBooks || checking || noChaptersBook}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape' && draft !== undefined) {
            event.preventDefault();
            setDraft(undefined);
          }
        }}
      />
      {noChaptersBook && (
        <span id="ptx-no-chapters" className="tw:text-muted-foreground">
          {t('exportPicker_noChapters')}
        </span>
      )}
      <p id="ptx-export-help" className="tw:basis-full tw:text-xs tw:text-muted-foreground">
        {withSeps('exportPicker_rangeHelp')}
      </p>
      {live && (
        <p
          id="ptx-export-live"
          role="status"
          className={`tw:basis-full tw:text-xs ${liveError ? 'tw:text-destructive' : 'tw:text-foreground'}`}
        >
          {live}
        </p>
      )}
    </div>
  );
}
