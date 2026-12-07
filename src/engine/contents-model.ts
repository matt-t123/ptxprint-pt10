/**
 * The PDF preview's Contents list: PTXprint's PDF carries bookmarks (a book, then its chapters), and
 * a click on one goes to its page. No PAPI imports, so it can be unit-tested under plain Node.
 */

/** A bookmark as pdf.js reads it, with the page its destination is on (1-based, if it resolved) */
export type OutlineNode = { title: string; page?: number; items?: OutlineNode[] };

export type ContentsEntry = {
  /** The bookmark's text: a book's name, or "<book> <chapter>" */
  title: string;
  /** The page it jumps to */
  page: number;
  /** 0 for a book, 1 for a chapter of it */
  depth: number;
};

/**
 * The bookmarks flattened in reading order, books at depth 0 and everything under them at depth 1.
 * A bookmark without a title or a page in this PDF is left out.
 */
export function contentsEntries(nodes: readonly OutlineNode[], pageCount: number): ContentsEntry[] {
  const entries: ContentsEntry[] = [];
  const add = (list: readonly OutlineNode[], depth: number) => {
    list.forEach((node) => {
      const title = node.title.replace(/\s+/g, ' ').trim();
      const { page } = node;
      if (title && page !== undefined && Number.isInteger(page) && page >= 1 && page <= pageCount)
        entries.push({ title, page, depth });
      if (node.items) add(node.items, 1);
    });
  };
  add(nodes, 0);
  return entries;
}
