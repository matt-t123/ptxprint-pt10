import { Button, Progress } from 'platform-bible-react';

/** A run's progress, just above the footer: the stage word, a bar and Stop */
export function ProgressBar({
  word,
  percent,
  detail,
  stopLabel,
  onStop,
}: {
  word: string;
  percent: number;
  /** The engine's own message, as a tooltip */
  detail?: string;
  stopLabel: string;
  onStop: () => void;
}) {
  return (
    <div
      id="ptx-progress"
      className="tw:flex tw:shrink-0 tw:flex-wrap tw:items-center tw:gap-3 tw:border-t tw:px-4 tw:py-2"
      role="status"
      title={detail}
    >
      <span id="ptx-progress-word">{word}</span>
      <Progress value={percent} className="tw:min-w-40 tw:flex-1" aria-label={word} />
      <Button id="ptx-stop" variant="outline" size="sm" onClick={onStop}>
        {stopLabel}
      </Button>
    </div>
  );
}
