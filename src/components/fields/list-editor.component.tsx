import { Button } from 'platform-bible-react';
import type { ReactNode } from 'react';

export type ListEditorStrings = {
  remove: string;
  moveUp: string;
  moveDown: string;
  empty: string;
};

/**
 * An ordered list of items, each with Move up / Move down / Remove, and a place for the control
 * that adds one (`adder`). The order is kept as the user sets it (it is meaningful: e.g. front
 * matter PDFs).
 */
export function ListEditor({
  id,
  items,
  strings,
  disabled = false,
  onRemove,
  onMove,
  adder,
}: {
  id: string;
  /** Each item's text as shown */
  items: readonly ReactNode[];
  strings: ListEditorStrings;
  disabled?: boolean;
  onRemove: (index: number) => void;
  onMove?: (index: number, by: -1 | 1) => void;
  adder?: ReactNode;
}) {
  return (
    <div id={id} className="tw:flex tw:flex-col tw:gap-1">
      {items.length === 0 ? (
        <span className="tw:text-muted-foreground">{strings.empty}</span>
      ) : (
        <ol className="tw:flex tw:flex-col tw:gap-1">
          {items.map((item, index) => (
            // The list has no ids; its order is what the user set
            // eslint-disable-next-line react/no-array-index-key
            <li key={index} className="tw:flex tw:items-center tw:gap-1">
              <span className="tw:min-w-0 tw:flex-1 tw:break-all">{item}</span>
              {onMove && (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onMove(index, -1)}
                    disabled={disabled || index === 0}
                    aria-label={strings.moveUp}
                    title={strings.moveUp}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onMove(index, 1)}
                    disabled={disabled || index === items.length - 1}
                    aria-label={strings.moveDown}
                    title={strings.moveDown}
                  >
                    ↓
                  </Button>
                </>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => onRemove(index)}
                disabled={disabled}
              >
                {strings.remove}
              </Button>
            </li>
          ))}
        </ol>
      )}
      {adder}
    </div>
  );
}
