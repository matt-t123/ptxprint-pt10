import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'platform-bible-react';
import type { ReactNode } from 'react';

export type LevelChoice = { level: number; label: string };

/**
 * The two rows at the top of the window: What to export, then Configuration with the View level
 * box. What to export and the configuration's controls are slots.
 */
export function TopRows({
  whatToExport,
  configurationLabel,
  configuration,
  configurationNote,
  viewLevelLabel,
  levels,
  level,
  onLevel,
  levelDisabled,
  levelReasonId,
  search,
}: {
  whatToExport: ReactNode;
  configurationLabel: string;
  configuration: ReactNode;
  /** The line under the row */
  configurationNote: string;
  viewLevelLabel: string;
  levels: LevelChoice[];
  level: number;
  onLevel: (level: number) => void;
  levelDisabled?: boolean;
  levelReasonId?: string;
  /** Search for settings, at the right end of the row */
  search?: ReactNode;
}) {
  return (
    <div id="ptx-top-rows" className="tw:flex tw:shrink-0 tw:flex-col">
      {whatToExport}
      <div
        id="ptx-configuration"
        className="tw:flex tw:flex-wrap tw:items-start tw:gap-x-4 tw:gap-y-2 tw:border-b tw:p-2"
        role="group"
        aria-labelledby="ptx-configuration-label"
      >
        <Label id="ptx-configuration-label" htmlFor="ptx-config-name" className="tw:mt-2">
          {configurationLabel}
        </Label>
        <div className="tw:flex tw:min-w-0 tw:flex-1 tw:flex-col tw:gap-1">{configuration}</div>
        <div className="tw:ms-auto tw:flex tw:flex-wrap tw:items-center tw:justify-end tw:gap-x-4 tw:gap-y-2">
          <div className="tw:flex tw:items-center tw:gap-2">
            <Label id="ptx-view-level-label" className="tw:font-medium">
              {viewLevelLabel}
            </Label>
            <Select
              value={String(level)}
              onValueChange={(value) => onLevel(Number(value))}
              disabled={levelDisabled}
            >
              <SelectTrigger
                id="ptx-view-level"
                className="tw:w-32"
                aria-labelledby="ptx-view-level-label"
                aria-describedby={levelReasonId}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {levels.map((l) => (
                  <SelectItem key={l.level} value={String(l.level)}>
                    {l.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {search}
        </div>
        <p id="ptx-config-note" className="tw:basis-full tw:text-xs tw:text-muted-foreground">
          {configurationNote}
        </p>
      </div>
    </div>
  );
}
