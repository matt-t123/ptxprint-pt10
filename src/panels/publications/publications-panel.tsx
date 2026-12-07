import papi from '@papi/frontend';
import { Canon } from '@sillsdev/scripture';
import { Button, Checkbox, Input } from 'platform-bible-react';
import { useRef, useState } from 'react';
import { InlineConfirm } from '../../components/fields/inline-confirm.component';
import { buildTypesetRequest } from '../../engine/views-model';
import type { PanelProps } from '../registry';
import { ActionButton, fill } from '../actions/action-ui';
import {
  addPublication,
  bookCodesIn,
  BOOKS_KEY,
  type BooksProblem,
  booksProblem,
  currentBooks,
  duplicatePublication,
  isSelected,
  pidProblem,
  printedSummary,
  printPlan,
  publicationDefault,
  publicationIds,
  publicationRows,
  publicationStatus,
  publicationsOf,
  publishableKeys,
  removePublication,
  renamePublication,
  SELECT_KEY,
  setPublicationValue,
  tickAll,
  varValue,
  type Publications,
} from '../actions/actions-model';

const isBook = (code: string) => Canon.isBookIdValid(code);

/**
 * PTXprint's Publications tab (publications.py): its publications, each with its books and values,
 * as unsaved changes (`extras.publications`, written on Save by PTXprint's writer). Print selected
 * makes one PDF per ticked publication, with the unsaved changes.
 */
export function PublicationsPanel({
  t,
  projectId,
  config,
  draft,
  busy,
  setExtras,
  feedback,
  exportChoice,
  setWorking,
}: PanelProps) {
  const pubs = publicationsOf(config.values, draft.extras);
  const ids = publicationIds(pubs);
  // Saved values with the unsaved changes over them
  const effective = { ...config.values, ...draft.changes };
  const publishable = publishableKeys(effective, pubs);
  const [current, setCurrent] = useState<string | undefined>(undefined);
  // PTXprint shows every publication's details when there are fewer than 6
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    ids.length < 6 ? Object.fromEntries(ids.map((p) => [p, true])) : {},
  );
  const [deleting, setDeleting] = useState<string | undefined>(undefined);
  const [names, setNames] = useState<Record<string, string>>({});
  const [printing, setPrinting] = useState<string | undefined>(undefined);
  /** Print selected found publications with invalid books and asks before skipping them */
  const [asking, setAsking] = useState<string | undefined>(undefined);
  const [lastExport, setLastExport] = useState<string | undefined>(undefined);
  const stopped = useRef(false);
  const highlighted = current && pubs[current] ? current : undefined;
  const status = publicationStatus(pubs, isBook);
  const change = (next: Publications) => {
    setAsking(undefined); // its question is about the publications as they were
    setExtras('publications', next);
  };
  const locked = busy || !!printing;

  const problemText = (problem: BooksProblem | undefined) => {
    if (!problem) return undefined;
    if (problem.kind === 'empty') return t('act_pub_booksEmpty');
    if (problem.kind === 'module') return t('act_pub_booksModule');
    return fill(t('act_pub_booksUnknown'), { codes: problem.codes.join(', ') });
  };
  const nameReason = (pid: string) => {
    const typed = names[pid];
    if (typed === undefined) return undefined;
    const problem = pidProblem(pubs, typed, pid);
    if (problem === 'empty') return t('act_pub_nameEmpty');
    if (problem === 'characters') return t('act_pub_nameChars');
    if (problem === 'exists') return fill(t('act_pub_nameExists'), { name: typed.trim() });
    return undefined;
  };

  const add = () => {
    const vars = Object.fromEntries(
      publishable.map((k) => [k, publicationDefault(k, effective, draft.extras)]),
    );
    const { pubs: next, pid } = addPublication(pubs, {
      title: varValue('maintitle', effective, draft.extras),
      books: currentBooks(exportChoice),
      vars,
      newName: t('act_pub_newName'),
    });
    change(next);
    setCurrent(pid);
    setExpanded({ ...expanded, [pid]: true });
    feedback('info', fill(t('act_pub_added'), { name: pid }));
  };
  const duplicate = () => {
    if (!highlighted) return;
    const { pubs: next, pid } = duplicatePublication(pubs, highlighted, (name) =>
      fill(t('act_pub_copyOf'), { name }),
    );
    change(next);
    setCurrent(pid);
    setExpanded({ ...expanded, [pid]: true });
    feedback('info', fill(t('act_pub_added'), { name: pid }));
  };
  const remove = (pid: string) => {
    change(removePublication(pubs, pid));
    setDeleting(undefined);
    setCurrent(undefined);
    feedback('info', fill(t('act_pub_deleted'), { name: pid }));
  };
  const commitName = (pid: string) => {
    const typed = names[pid];
    if (typed === undefined) return;
    if (pidProblem(pubs, typed, pid)) return; // the reason shows under it until it is fixed
    if (typed.trim() !== pid) {
      change(renamePublication(pubs, pid, typed));
      setCurrent(typed.trim());
      setExpanded({ ...expanded, [typed.trim()]: !!expanded[pid] });
    }
    const rest = { ...names };
    delete rest[pid];
    setNames(rest);
  };

  /** Publications.py onPubPrint: one PDF per ticked publication, one after another */
  const printSelected = async (confirmed = false) => {
    const plan = printPlan(pubs, isBook);
    const skipped = plan.skipped.map((s) => `${s.pid} (${problemText(s.problem)})`).join('; ');
    setAsking(undefined);
    if (!plan.print.length) {
      feedback('warn', t('act_pub_noneCanPrint'), skipped);
      return;
    }
    // PTXprint asks before skipping publications whose books are invalid
    if (skipped && !confirmed) {
      setAsking(skipped);
      return;
    }
    const made: Array<{ pid: string; file: string }> = [];
    const failed: string[] = [];
    let exportPath: string | undefined;
    stopped.current = false;
    setLastExport(undefined);
    setWorking?.(t('act_pub_print'));
    try {
      for (let i = 0; i < plan.print.length && !stopped.current; i += 1) {
        const pid = plan.print[i];
        setPrinting(fill(t('act_pub_printing'), { name: pid, n: i + 1, total: plan.print.length }));
        try {
          // One after another: Paratext runs one PTXprint job at a time
          // eslint-disable-next-line no-await-in-loop
          const result = await papi.commands.sendCommand('ptxprintPt10.typeset', {
            ...buildTypesetRequest({
              projectId,
              books: bookCodesIn(pubs[pid][BOOKS_KEY] ?? ''),
              config: config.name,
              draft,
              locked: config.locked,
            }),
            publication: pid,
          });
          if (result.ok) {
            // Made, but maybe not copied to the export folder: then where it is, and why
            const file = result.exportName ?? `${result.pdfPath} (${result.exportError ?? ''})`;
            made.push({ pid, file });
            if (result.exportPath) exportPath = result.exportPath;
          } else if (!stopped.current) failed.push(`${pid}: ${result.error}`);
        } catch (e) {
          if (!stopped.current) failed.push(`${pid}: ${String(e)}`);
        }
      }
    } finally {
      setPrinting(undefined);
      setWorking?.(undefined);
    }
    setLastExport(exportPath);
    const parts = [
      made.length
        ? fill(t('act_pub_printed'), { n: made.length, files: printedSummary(made) })
        : '',
      skipped ? fill(t('act_pub_skipped'), { list: skipped }) : '',
      stopped.current
        ? fill(t('act_pub_stopped'), { n: made.length, total: plan.print.length })
        : '',
    ].filter(Boolean);
    if (failed.length)
      feedback(
        'warn',
        t('act_pub_failedTitle'),
        [fill(t('act_pub_failed'), { list: failed.join('; ') }), ...parts].join(' '),
      );
    else feedback(skipped || stopped.current ? 'warn' : 'info', parts.join(' '));
  };
  const stop = async () => {
    stopped.current = true;
    try {
      await papi.commands.sendCommand('ptxprintPt10.cancel', projectId);
    } catch {
      // The loop stops before the next publication anyway
    }
  };
  const openFolder = async () => {
    if (!lastExport) return;
    try {
      const result = await papi.commands.sendCommand('ptxprintPt10.openFolder', lastExport);
      if (result.ok) feedback('info', t('act_openedFolder'));
      else feedback('warn', result.error);
    } catch (e) {
      feedback('warn', String(e));
    }
  };

  let printReason: string | undefined;
  if (busy) printReason = t('act_busy');
  else if (status.chosen === 0) printReason = t('act_pub_needTick');
  const editReason = busy ? t('act_busy') : undefined;
  const needHighlight = highlighted ? undefined : t('act_pub_needHighlight');
  const statusText =
    status.total === 0
      ? t('act_pub_none')
      : fill(t('act_pub_status'), { chosen: status.chosen, total: status.total }) +
        (status.invalid ? `  ${fill(t('act_pub_invalid'), { n: status.invalid })}` : '');

  return (
    <div id="ptx-publications" className="tw:flex tw:flex-col tw:gap-2">
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <ActionButton
          id="ptx-pub-add"
          label={t('act_pub_add')}
          tip={t('act_pub_add_tip')}
          reason={editReason}
          onClick={add}
        />
        <ActionButton
          id="ptx-pub-duplicate"
          label={t('act_pub_duplicate')}
          tip={t('act_pub_duplicate_tip')}
          reason={editReason ?? needHighlight}
          onClick={duplicate}
        />
        <ActionButton
          id="ptx-pub-delete"
          label={t('act_pub_delete')}
          tip={t('act_pub_delete_tip')}
          reason={editReason ?? needHighlight}
          onClick={() => setDeleting(highlighted)}
        />
        <Button
          id="ptx-pub-expand"
          variant="ghost"
          size="sm"
          title={t('act_pub_expandAll_tip')}
          onClick={() => setExpanded(Object.fromEntries(ids.map((p) => [p, true])))}
        >
          {t('act_pub_expandAll')}
        </Button>
        <Button
          id="ptx-pub-collapse"
          variant="ghost"
          size="sm"
          title={t('act_pub_collapseAll_tip')}
          onClick={() => setExpanded({})}
        >
          {t('act_pub_collapseAll')}
        </Button>
      </div>
      {deleting && pubs[deleting] && (
        <InlineConfirm
          id="ptx-pub-delete-confirm"
          message={fill(t('act_pub_deleteAsk'), { name: deleting })}
          cancelLabel={t('act_cancel')}
          confirmLabel={t('act_pub_deleteConfirm')}
          destructive
          onCancel={() => setDeleting(undefined)}
          onConfirm={() => remove(deleting)}
        />
      )}
      {ids.length > 0 && (
        <div className="tw:flex tw:flex-col tw:gap-1">
          <div className="tw:flex tw:items-center tw:gap-2 tw:text-sm tw:font-medium">
            <Checkbox
              id="ptx-pub-tickall"
              aria-label={t('act_pub_tickAll')}
              title={t('act_pub_tickAll')}
              checked={ids.every((p) => isSelected(pubs[p]))}
              onCheckedChange={() => change(tickAll(pubs))}
              disabled={locked}
            />
            <span className="tw:w-8" />
            <span className="tw:w-48">{t('act_pub_name')}</span>
            <span>{t('act_pub_books')}</span>
          </div>
          {ids.map((pid) => {
            const pub = pubs[pid];
            const books = pub[BOOKS_KEY] ?? '';
            const reason = nameReason(pid) ?? problemText(booksProblem(books, isBook));
            return (
              // Any of a publication's controls taking focus highlights it (for Duplicate, Delete…)
              <div
                key={pid}
                id={`ptx-pub-${pid}`}
                onFocus={() => setCurrent(pid)}
                className={`tw:flex tw:flex-col tw:gap-1 tw:rounded-md tw:p-1 ${highlighted === pid ? 'tw:bg-muted' : ''}`}
              >
                <div className="tw:flex tw:items-center tw:gap-2">
                  <Checkbox
                    aria-label={`${t('act_pub_print_col')}: ${pid}`}
                    checked={isSelected(pub)}
                    disabled={locked}
                    onCheckedChange={(v) =>
                      change(setPublicationValue(pubs, pid, SELECT_KEY, v ? 'true' : 'false'))
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="tw:w-8"
                    aria-expanded={!!expanded[pid]}
                    aria-label={fill(t('act_pub_details'), { name: pid })}
                    onClick={() => setExpanded({ ...expanded, [pid]: !expanded[pid] })}
                  >
                    {expanded[pid] ? '▾' : '▸'}
                  </Button>
                  <Input
                    className="tw:w-48 tw:font-semibold"
                    aria-label={t('act_pub_name')}
                    value={names[pid] ?? pid}
                    disabled={locked}
                    onChange={(e) => setNames({ ...names, [pid]: e.target.value })}
                    onBlur={() => commitName(pid)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitName(pid);
                    }}
                  />
                  <Input
                    className="tw:min-w-0 tw:flex-1"
                    aria-label={fill(t('act_pub_booksOf'), { name: pid })}
                    value={books}
                    disabled={locked}
                    onChange={(e) =>
                      change(setPublicationValue(pubs, pid, BOOKS_KEY, e.target.value))
                    }
                  />
                </div>
                {reason && (
                  <span className="tw:ms-20 tw:text-sm tw:text-muted-foreground">{reason}</span>
                )}
                {expanded[pid] &&
                  publicationRows(pub, publishable, (k) =>
                    publicationDefault(k, effective, draft.extras),
                  ).map(({ key, value }) => (
                    <div key={key} className="tw:ms-20 tw:flex tw:items-center tw:gap-2">
                      <span className="tw:w-40 tw:text-sm">{key}</span>
                      <Input
                        className="tw:min-w-0 tw:flex-1"
                        aria-label={`${pid}: ${key}`}
                        value={value}
                        disabled={locked}
                        onChange={(e) =>
                          change(setPublicationValue(pubs, pid, key, e.target.value))
                        }
                      />
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      )}
      {asking && !printing && (
        <InlineConfirm
          id="ptx-pub-skip-confirm"
          message={
            <>
              <strong className="tw:block">{t('act_pub_skipTitle')}</strong>
              {fill(t('act_pub_skipAsk'), { list: asking })}
            </>
          }
          cancelLabel={t('act_cancel')}
          confirmLabel={t('act_pub_skipConfirm')}
          onCancel={() => setAsking(undefined)}
          onConfirm={() => printSelected(true)}
        />
      )}
      <span id="ptx-pub-status" role="status" className="tw:text-sm">
        {printing ?? statusText}
      </span>
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <ActionButton
          id="ptx-pub-print"
          label={t('act_pub_print')}
          tip={t('act_pub_print_tip')}
          variant="default"
          reason={printing ? undefined : printReason}
          running={!!printing}
          onClick={() => printSelected()}
        />
        {printing && (
          <Button id="ptx-pub-stop" variant="outline" size="sm" onClick={stop}>
            {t('act_pub_stop')}
          </Button>
        )}
        {lastExport && !printing && (
          <Button id="ptx-pub-openfolder" variant="outline" size="sm" onClick={openFolder}>
            {t('act_openFolder')}
          </Button>
        )}
      </div>
    </div>
  );
}
