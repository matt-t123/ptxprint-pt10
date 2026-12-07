import { Ellipsis } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'platform-bible-react';
import type { MenuEntry, MenuEntryId } from '../../engine/config-menu-model';

/**
 * The "…" button beside the Configuration box and its menu. An entry that cannot be used is greyed
 * with the reason under it.
 */
export function ConfigMenu({
  entries,
  t,
  disabled,
  disabledReason,
  onChoose,
}: {
  entries: MenuEntry[];
  t: (key: string) => string;
  /** The whole menu waits (a save or another action is running) */
  disabled?: boolean;
  /** Why the whole menu waits, as the button's tooltip */
  disabledReason?: string;
  onChoose: (id: MenuEntryId) => void;
}) {
  const tooltips: Partial<Record<MenuEntryId, string>> = {
    reset: t('reset_tooltip'),
    delete: t('delete_tooltip'),
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          id="ptx-config-more"
          variant="outline"
          size="icon"
          aria-label={t('configMore')}
          title={disabled && disabledReason ? disabledReason : t('configMore')}
          disabled={disabled}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="tw:min-w-56">
        {entries.map((entry) => (
          <div key={entry.id}>
            {entry.separatorBefore && <DropdownMenuSeparator />}
            <DropdownMenuItem
              id={`ptx-config-menu-${entry.id}`}
              disabled={!!entry.reason}
              title={tooltips[entry.id]}
              onSelect={() => onChoose(entry.id)}
            >
              <div className="tw:flex tw:flex-col">
                <span>{t(entry.label)}</span>
                {entry.reason && (
                  <span
                    id={`ptx-config-menu-${entry.id}-why`}
                    className="tw:text-xs tw:text-muted-foreground"
                  >
                    {t(entry.reason)}
                  </span>
                )}
              </div>
            </DropdownMenuItem>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
