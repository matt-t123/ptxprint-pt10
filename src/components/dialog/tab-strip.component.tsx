import { ChevronsUpDown } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  TabsList,
  TabsTrigger,
} from 'platform-bible-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fitTabs, TAB_GAP } from '../../engine/tab-overflow-model';

export type StripTab = { id: string; label: string };

/**
 * One row of PTXprint's tabs that never wraps: tabs that do not fit go into a "More tabs" menu and
 * the selected tab is always one of the visible ones. Lives inside the settings `Tabs`.
 */
export function TabStrip({
  tabs,
  value,
  moreLabel,
  listLabel,
  disabledExcept,
  disabledReasonId,
  onChange,
}: {
  tabs: StripTab[];
  value: string | undefined;
  moreLabel: string;
  listLabel: string;
  /** While a panel's action works only this tab can be left on */
  disabledExcept?: string;
  disabledReasonId?: string;
  onChange: (id: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement | undefined>(undefined);
  const lastWidth = useRef(0);
  // undefined: measuring, every tab is drawn once so its width can be read
  const [widths, setWidths] = useState<number[] | undefined>(undefined);
  const [rowWidth, setRowWidth] = useState(0);
  const tabKey = tabs.map((t) => `${t.id}:${t.label}`).join('|');
  useLayoutEffect(() => setWidths(undefined), [tabKey]);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (widths || !box) return;
    const measured = Array.from(box.querySelectorAll('[role="tab"]')).map(
      (el) => el.getBoundingClientRect().width,
    );
    if (measured.length !== tabs.length) return;
    setRowWidth(box.clientWidth);
    setWidths(measured);
  }, [widths, tabs.length]);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const observer = new ResizeObserver(() => {
      if (Math.abs(box.clientWidth - lastWidth.current) > 1) {
        lastWidth.current = box.clientWidth;
        setWidths(undefined);
      }
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const ids = tabs.map((t) => t.id);
  const fit = widths ? fitTabs(ids, widths, rowWidth, value) : { shown: ids, hidden: [] };
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const isOff = (id: string) => !!disabledExcept && id !== disabledExcept;
  return (
    <div
      ref={(el) => {
        boxRef.current = el ?? undefined;
      }}
      className="tw:flex tw:shrink-0 tw:items-center tw:overflow-hidden tw:border-b tw:p-2"
      style={{ columnGap: TAB_GAP }}
    >
      <TabsList
        aria-label={listLabel}
        className="tw:h-auto tw:min-w-0 tw:flex-1 tw:flex-nowrap tw:justify-start tw:overflow-hidden"
      >
        {fit.shown.map((id) => (
          // Leaving a tab unmounts its panel, which would lose its Stop button and errors
          <TabsTrigger
            key={id}
            value={id}
            id={`ptx-tab-${id}`}
            className="tw:flex-none"
            disabled={isOff(id)}
            aria-describedby={disabledReasonId}
          >
            {byId.get(id)?.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {fit.hidden.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="ptx-more-tabs"
              variant="outline"
              size="icon"
              className="tw:shrink-0"
              aria-label={moreLabel}
              title={moreLabel}
              disabled={!!disabledExcept}
              aria-describedby={disabledReasonId}
            >
              <ChevronsUpDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {fit.hidden.map((id) => (
              <DropdownMenuItem key={id} id={`ptx-more-tab-${id}`} onSelect={() => onChange(id)}>
                {byId.get(id)?.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
