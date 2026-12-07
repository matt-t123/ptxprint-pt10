import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription } from 'platform-bible-react';
import type { ReactNode } from 'react';

/** Status box in the Paratext 10 theme: the icon tells the tone, errors use the destructive style */
export function Notice({
  tone,
  children,
}: {
  tone: 'info' | 'warn' | 'error';
  children: ReactNode;
}) {
  const Icon = { info: Info, warn: TriangleAlert, error: CircleAlert }[tone];
  return (
    <Alert
      role={tone === 'info' ? 'status' : 'alert'}
      variant={tone === 'error' ? 'destructive' : 'default'}
    >
      <Icon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
