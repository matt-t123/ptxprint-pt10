import { Textarea } from 'platform-bible-react';

/** A text area (copyright, colophon, file contents): its text as typed, line breaks kept */
export function MultilineField({
  id,
  value,
  disabled = false,
  rows = 4,
  maxLength,
  describedBy,
  onChange,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  rows?: number;
  maxLength?: number;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Textarea
      id={id}
      value={value}
      rows={rows}
      maxLength={maxLength}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
      aria-describedby={describedBy}
      className="tw:w-full"
      spellCheck={false}
    />
  );
}
