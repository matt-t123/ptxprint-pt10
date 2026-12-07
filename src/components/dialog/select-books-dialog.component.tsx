import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from 'platform-bible-react';
import { useState } from 'react';
import {
  type BookGroup,
  booksInGroup,
  invertBooks,
  listedBooks,
  onlyGroup,
  toggleAll,
  toggleBook,
} from '../../engine/book-groups-model';
import type { NameOf } from '../../engine/range-model';
import useReturnFocus from './use-return-focus';

/**
 * PTXprint's own Select books to export to PDF dialog: each book by name (its code in the tooltip),
 * All books, one testament, Deuterocanon, Extra material, Toggle books and Reset all. Old Testament
 * and New Testament select only that testament. Mounted only while open, so it starts from
 * `initial`.
 */
export function SelectBooksDialog({
  t,
  present,
  nameOf,
  initial,
  frontMatterLevel,
  onUse,
  onCancel,
  onFrontMatter,
}: {
  t: (key: string) => string;
  present: readonly string[];
  nameOf: NameOf;
  initial: readonly string[];
  /** The View level name from which the Peripherals tab shows, while it is hidden; else undefined */
  frontMatterLevel: string | undefined;
  onUse: (books: string[]) => void;
  onCancel: () => void;
  /** The link: opens the Peripherals tab (only when it shows) */
  onFrontMatter: () => void;
}) {
  useReturnFocus();
  const listed = listedBooks(present);
  const [sel, setSel] = useState<string[]>(() => listed.filter((b) => initial.includes(b)));

  const groupButton = (group: BookGroup, id: string, label: string, tooltip: string) => {
    const none = booksInGroup(group, present).length === 0;
    return (
      <Button
        id={id}
        variant="outline"
        size="sm"
        title={tooltip}
        onClick={() => setSel(onlyGroup(group, present))}
        disabled={none}
      >
        {label}
      </Button>
    );
  };
  const optionalGroup = (group: BookGroup, id: string, label: string, reason: string) => {
    if (booksInGroup(group, present).length > 0) return groupButton(group, id, label, label);
    return (
      <span title={reason} className="tw:inline-flex tw:cursor-not-allowed">
        <Button
          id={id}
          variant="outline"
          size="sm"
          disabled
          aria-describedby={`${id}-reason`}
          className="tw:pointer-events-none"
        >
          {label}
        </Button>
        <span id={`${id}-reason`} className="tw:sr-only">
          {reason}
        </span>
      </span>
    );
  };

  const frontMatterTip = `${t('booksDialog_frontMatter_tooltip')}${
    frontMatterLevel
      ? `\n\n${t('booksDialog_frontMatter_level').replace('{level}', frontMatterLevel)}`
      : ''
  }`;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent id="ptx-books-dialog" className="tw:sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('booksDialog_title')}</DialogTitle>
          <DialogDescription className="tw:sr-only">
            {t('booksDialog_description')}
          </DialogDescription>
        </DialogHeader>
        <div id="ptx-books-list" className="tw:flex tw:flex-wrap tw:gap-2">
          {listed.map((book) => {
            const on = sel.includes(book);
            return (
              <Button
                key={book}
                id={`ptx-book-${book}`}
                variant={on ? 'default' : 'outline'}
                size="sm"
                aria-pressed={on}
                title={book}
                onClick={() => setSel(toggleBook(sel, book, present))}
              >
                {nameOf(book)}
              </Button>
            );
          })}
        </div>
        <div className="tw:flex tw:flex-wrap tw:gap-2">
          <Button
            id="ptx-books-all"
            variant="outline"
            size="sm"
            title={t('booksDialog_all_tooltip')}
            onClick={() => setSel(toggleAll(sel, present))}
          >
            {t('exportPicker_allBooks')}
          </Button>
          {groupButton(
            'oldTestament',
            'ptx-books-ot',
            t('booksDialog_oldTestament'),
            t('booksDialog_oldTestament_tooltip'),
          )}
          {groupButton(
            'newTestament',
            'ptx-books-nt',
            t('booksDialog_newTestament'),
            t('booksDialog_newTestament_tooltip'),
          )}
          {optionalGroup(
            'deuterocanon',
            'ptx-books-dc',
            t('booksDialog_deuterocanon'),
            t('booksDialog_deuterocanon_none'),
          )}
          {optionalGroup(
            'extraMaterial',
            'ptx-books-extra',
            t('booksDialog_extraMaterial'),
            t('booksDialog_extraMaterial_none'),
          )}
          <Button
            id="ptx-books-toggle"
            variant="outline"
            size="sm"
            title={t('booksDialog_toggle_tooltip')}
            onClick={() => setSel(invertBooks(sel, present))}
          >
            {t('booksDialog_toggle')}
          </Button>
          <Button
            id="ptx-books-reset"
            variant="outline"
            size="sm"
            title={t('booksDialog_reset_tooltip')}
            onClick={() => setSel([])}
          >
            {t('booksDialog_reset')}
          </Button>
        </div>
        <span
          title={frontMatterTip}
          className={frontMatterLevel ? 'tw:w-fit tw:cursor-not-allowed' : 'tw:w-fit'}
        >
          <Button
            id="ptx-books-front-matter"
            variant="link"
            size="sm"
            disabled={!!frontMatterLevel}
            aria-describedby={frontMatterLevel ? 'ptx-books-front-matter-reason' : undefined}
            className="tw:h-auto tw:p-0 tw:text-muted-foreground"
            onClick={onFrontMatter}
          >
            {t('booksDialog_frontMatter')}
          </Button>
          {frontMatterLevel && (
            <span id="ptx-books-front-matter-reason" className="tw:sr-only">
              {t('booksDialog_frontMatter_level').replace('{level}', frontMatterLevel)}
            </span>
          )}
        </span>
        <DialogFooter>
          <Button id="ptx-books-cancel" variant="outline" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button id="ptx-books-use" onClick={() => onUse(sel)}>
            {t('booksDialog_use')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
