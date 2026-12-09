import papi from '@papi/frontend';
import { Button } from 'platform-bible-react';
import { useState } from 'react';
import type { PanelProps } from '../registry';
import { ActionButton, fill, requestFields, useAction } from '../actions/action-ui';
import { HELP_URL } from '../actions/actions-model';

/**
 * The tools below the home page link (Create archive, Tidy up, Typesetting report, projects folder
 * line) are out of the Paratext 10 design for this cycle: kept in the code, not shown.
 */
export const SHOW_HELP_TOOLS = false;

/**
 * PTXprint's Help tab: its home page link. PTXprint's folder links and "change projects folder" are
 * not offered: Paratext 10 chooses the project.
 */
export function HelpPanel({
  t,
  projectId,
  busy,
  level,
  config,
  draft,
  engine,
  feedback,
  exportChoice,
  setWorking,
}: PanelProps) {
  const [archive, setArchive] = useState<string | undefined>(undefined);
  const [report, setReport] = useState<{ text: string; title: string } | undefined>(undefined);
  const { running, run } = useAction(setWorking, (e) => feedback('error', String(e)));
  const wait = busy ? t('act_busy') : undefined;
  const books = exportChoice?.books ?? [];
  const archiveLabel = t('act_help_archive');

  const createArchive = () =>
    run('archive', archiveLabel, async () => {
      setArchive(undefined);
      feedback('info', t('act_help_archiving'));
      const result = await engine('createArchive', {
        ...requestFields(config, draft),
        books,
        ...(exportChoice?.chapters ? { chapters: exportChoice.chapters } : {}),
      });
      if (!result.ok) {
        if (result.cancelled) return feedback('info', t('act_help_archiveStopped'));
        return feedback('error', result.error);
      }
      const info: Record<string, unknown> =
        result.archive && typeof result.archive === 'object' ? { ...result.archive } : {};
      if (typeof info.exportError === 'string') return feedback('warn', info.exportError);
      if (typeof info.exportPath === 'string') setArchive(info.exportPath);
      const name = typeof info.exportName === 'string' ? info.exportName : '';
      // PTXprint makes the archive even when the PDF fails
      if (typeof result.pdfError === 'string')
        return feedback(
          'warn',
          fill(t('act_help_archivedNoPdf'), { name, error: result.pdfError }),
        );
      return feedback('info', fill(t('act_help_archived'), { name }));
    });
  const stopArchive = async () => {
    try {
      await papi.commands.sendCommand('ptxprintPt10.cancel', projectId, true);
    } catch (e) {
      feedback('warn', String(e));
    }
  };
  const showReport = () =>
    run('report', t('act_help_report'), async () => {
      const result = await engine('typesetReport', { config: config.name });
      if (!result.ok) return feedback('warn', result.error);
      return setReport({
        text: typeof result.text === 'string' ? result.text : '',
        title: fill(t('act_help_report_title'), {
          name: typeof result.name === 'string' ? result.name : '',
          made: typeof result.made === 'string' ? result.made : '',
        }),
      });
    });
  const tidy = () =>
    run('tidy', t('act_help_tidy'), async () => {
      const result = await engine('tidyUp');
      if (!result.ok) return feedback('warn', result.error);
      setReport(undefined);
      return feedback(
        result.left ? 'warn' : 'info',
        typeof result.message === 'string' ? result.message : t('act_help_tidied'),
      );
    });
  const openHelp = async () => {
    try {
      const result = await engine('openHelp', { url: HELP_URL });
      if (result.ok) feedback('info', t('act_help_opened'));
      else feedback('warn', result.error);
    } catch (e) {
      feedback('warn', String(e));
    }
  };
  const openArchiveFolder = async () => {
    if (!archive) return;
    try {
      const result = await engine('openArchiveFolder', { path: archive });
      if (result.ok) feedback('info', t('act_openedFolder'));
      else feedback('warn', result.error);
    } catch (e) {
      feedback('warn', String(e));
    }
  };

  return (
    <div id="ptx-help" className="tw:flex tw:flex-col tw:gap-3">
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <span>{t('act_help_link_label')}</span>
        <Button
          id="ptx-help-link"
          variant="link"
          className="tw:h-auto tw:p-0"
          title={t('act_help_link_tip')}
          onClick={openHelp}
        >
          {t('act_help_link')}
        </Button>
      </div>
      {SHOW_HELP_TOOLS && level >= 4 && (
        <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <ActionButton
            id="ptx-help-archive"
            label={archiveLabel}
            tip={t('act_help_archive_tip')}
            reason={wait ?? (books.length ? undefined : t('act_noBooks'))}
            running={running === 'archive'}
            onClick={createArchive}
          />
          {running === 'archive' && (
            <Button id="ptx-help-archive-stop" variant="outline" size="sm" onClick={stopArchive}>
              {t('act_help_stop')}
            </Button>
          )}
          {archive && !running && (
            <Button
              id="ptx-help-archive-folder"
              variant="outline"
              size="sm"
              onClick={openArchiveFolder}
            >
              {t('act_openFolder')}
            </Button>
          )}
        </div>
      )}
      {SHOW_HELP_TOOLS && level >= 4 && (
        <ActionButton
          id="ptx-help-tidy"
          label={t('act_help_tidy')}
          tip={t('act_help_tidy_tip')}
          reason={wait}
          running={running === 'tidy'}
          onClick={tidy}
        />
      )}
      {SHOW_HELP_TOOLS && level >= 5 && (
        <div className="tw:flex tw:flex-col tw:gap-2">
          <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
            <span>{t('act_help_report_label')}</span>
            <ActionButton
              id="ptx-help-report"
              label={t('act_help_report')}
              tip={t('act_help_report_tip')}
              reason={wait}
              running={running === 'report'}
              onClick={showReport}
            />
            {report && (
              <Button
                id="ptx-help-report-hide"
                variant="ghost"
                size="sm"
                onClick={() => setReport(undefined)}
              >
                {t('act_help_report_hide')}
              </Button>
            )}
          </div>
          {report && (
            <section aria-label={report.title} className="tw:flex tw:flex-col tw:gap-1">
              <span className="tw:font-medium">{report.title}</span>
              <pre
                id="ptx-help-report-text"
                className="tw:max-h-96 tw:overflow-auto tw:whitespace-pre-wrap tw:rounded-md tw:border tw:p-2 tw:text-sm"
              >
                {report.text}
              </pre>
            </section>
          )}
          <span className="tw:text-sm tw:text-muted-foreground">{t('act_help_projectsDir')}</span>
        </div>
      )}
    </div>
  );
}
