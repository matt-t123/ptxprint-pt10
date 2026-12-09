import { useCallback, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, SearchBar } from 'platform-bible-react';
import {
  moveActive,
  searchIsOpen,
  searchSettings,
  shownFrom,
} from '../../engine/settings-search-model';
import type { SettingHit } from '../../engine/settings-search-model';
import type { ViewsSchema } from '../../engine/views-model';

/**
 * PTXprint's "Search for settings" on Paratext 10's standard search box: two or more letters list
 * the matching settings of every tab; arrows and Enter (or a click) choose one; Escape clears. It
 * sits compact (a search button) until clicked, then expands in place; choosing a result, Escape or
 * a click away while the box is empty collapses it (focus returns to the button after the first
 * two).
 */
export function SettingsSearch({
  expanded,
  onExpandedChange,
  openLabel,
  inputRef,
  schema,
  index,
  level,
  typed,
  onTyped,
  onChoose,
  onEscapeWhenEmpty,
  placeholder,
  listLabel,
  emptyText,
  shownFromText,
}: {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Tooltip and accessible name of the compact button */
  openLabel: string;
  inputRef: { current: HTMLInputElement | undefined };
  schema: ViewsSchema;
  index: readonly SettingHit[];
  /** The View level now */
  level: number;
  typed: string;
  onTyped: (typed: string) => void;
  onChoose: (hit: SettingHit) => void;
  /** Escape in an empty box */
  onEscapeWhenEmpty: () => void;
  placeholder: string;
  listLabel: string;
  /** The empty-result sentence for what was typed */
  emptyText: (word: string) => string;
  /** "shows from <level>" for a level name */
  shownFromText: (levelName: string) => string;
}) {
  const [active, setActive] = useState(0);
  // Set when Escape or choosing a result collapses the box: focus then goes back to the button
  const refocusButton = useRef(false);
  const choose = (hit: SettingHit) => {
    refocusButton.current = true;
    onChoose(hit);
    onExpandedChange(false);
  };
  const results = searchSettings(index, typed);
  const open = searchIsOpen(typed);
  const row = Math.min(active, Math.max(results.length - 1, 0));
  useEffect(() => setActive(0), [typed]);
  const [box, setBox] = useState<HTMLDivElement | undefined>(undefined);
  const boxRef = useCallback((el: HTMLDivElement | null) => setBox(el ?? undefined), []);
  // Arrows, Enter and Escape work from the box and from the list
  const onKey = (event: KeyboardEvent) => {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
      event.preventDefault();
      setActive(moveActive(row, event.key, results.length));
    } else if (event.key === 'Enter' && results.length) {
      event.preventDefault();
      choose(results[row]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (typed) onTyped('');
      else {
        refocusButton.current = true;
        onEscapeWhenEmpty();
        onExpandedChange(false);
      }
    }
  };
  const latestKey = useRef(onKey);
  latestKey.current = onKey;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => latestKey.current(event);
    box?.addEventListener('keydown', listener);
    return () => box?.removeEventListener('keydown', listener);
  }, [box]);
  // Expanding focuses the box
  useEffect(() => {
    if (expanded && box) inputRef.current?.focus();
  }, [expanded, box, inputRef]);
  // After a keyboard or choose collapse, the compact button takes focus back
  useEffect(() => {
    if (expanded || !refocusButton.current) return;
    refocusButton.current = false;
    document.getElementById('ptx-search-open')?.focus();
  }, [expanded]);
  // A click away while the box is empty collapses it
  const emptyNow = typed === '';
  useEffect(() => {
    if (!expanded || !emptyNow || !box) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !box.contains(event.target)) onExpandedChange(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [expanded, emptyNow, box, onExpandedChange]);
  if (!expanded) {
    return (
      <Button
        id="ptx-search-open"
        variant="outline"
        size="icon"
        className="tw:h-8"
        title={openLabel}
        aria-label={openLabel}
        onClick={() => onExpandedChange(true)}
      >
        <Search className="tw:size-4" />
      </Button>
    );
  }
  return (
    <div ref={boxRef} className="tw:relative">
      <SearchBar
        id="ptx-search"
        ref={(el) => {
          inputRef.current = el ?? undefined;
        }}
        value={typed}
        onSearch={onTyped}
        placeholder={placeholder}
        className="tw:w-44"
      />
      {open && (
        <div
          id="ptx-search-results"
          role="listbox"
          aria-label={listLabel}
          className="tw:absolute tw:end-0 tw:top-full tw:z-20 tw:mt-1 tw:max-h-64 tw:w-80 tw:max-w-[calc(100vw-3rem)] tw:overflow-auto tw:rounded-md tw:border tw:bg-popover tw:p-1 tw:shadow-md"
        >
          {results.length ? (
            results.map((hit, position) => {
              const from = shownFrom(schema, hit, level);
              return (
                <button
                  key={hit.key}
                  type="button"
                  role="option"
                  aria-selected={position === row}
                  data-ptx-result={hit.id}
                  className={`tw:flex tw:w-full tw:flex-col tw:rounded tw:px-2 tw:py-1 tw:text-start tw:text-sm tw:hover:bg-accent ${position === row ? 'tw:bg-accent' : ''}`}
                  onMouseEnter={() => setActive(position)}
                  onClick={() => choose(hit)}
                >
                  <span>{hit.label}</span>
                  <span className="tw:text-xs tw:text-muted-foreground">
                    {hit.tabLabel}
                    {hit.groupLabel ? ` › ${hit.groupLabel}` : ''}
                    {from ? ` · ${shownFromText(from)}` : ''}
                  </span>
                </button>
              );
            })
          ) : (
            <p id="ptx-search-empty" className="tw:p-2 tw:text-sm tw:text-muted-foreground">
              {emptyText(typed.trim())}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
