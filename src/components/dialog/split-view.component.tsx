import type { PointerEvent, ReactNode } from 'react';
import { useRef } from 'react';
import { clampSplit, splitAfterKey, splitFromPointer } from '../../engine/split-model';

/** Settings and PDF side by side; the divider drags either side down to nothing */
export function SplitView({
  percent,
  onPercent,
  label,
  left,
  right,
}: {
  /** The settings' share of the width */
  percent: number;
  onPercent: (percent: number) => void;
  label: string;
  left: ReactNode;
  right: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement | undefined>(undefined);
  const share = clampSplit(percent);
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const box = boxRef.current;
    if (!box) return;
    const move = (e: globalThis.PointerEvent) => {
      const rect = box.getBoundingClientRect();
      onPercent(splitFromPointer(e.clientX, rect.left, rect.width));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };
  return (
    <div
      ref={(el) => {
        boxRef.current = el ?? undefined;
      }}
      id="ptx-split"
      className="tw:flex tw:min-h-0 tw:flex-1"
    >
      <div
        id="ptx-settings-side"
        // The divider's own width stays on screen at 100%
        style={{ width: `calc((100% - 6px) * ${share / 100})` }}
        className="tw:flex tw:min-h-0 tw:min-w-0 tw:shrink-0 tw:flex-col tw:overflow-hidden"
      >
        {left}
      </div>
      {/* The window splitter pattern: a focusable separator that arrow keys and the pointer move */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        id="ptx-divider"
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share)}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="tw:w-1.5 tw:shrink-0 tw:cursor-col-resize tw:bg-border tw:hover:bg-ring tw:focus-visible:bg-ring"
        onPointerDown={startDrag}
        onKeyDown={(event) => {
          const next = splitAfterKey(share, event.key);
          if (next !== share) {
            event.preventDefault();
            onPercent(next);
          }
        }}
      />
      <div
        id="ptx-pdf-side"
        className="tw:flex tw:min-h-0 tw:min-w-0 tw:flex-1 tw:flex-col tw:overflow-hidden"
      >
        {right}
      </div>
    </div>
  );
}
