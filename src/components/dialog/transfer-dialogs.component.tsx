import papi from '@papi/frontend';
import type { PtxEngineResult, PtxListProjectsResult } from 'ptxprint-pt10';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fill, requestFields, SETTINGS_BY_KEY } from '../../panels/actions/action-ui';
import { importedChanges, mergedVars } from '../../panels/actions/actions-model';
import type { PanelProps } from '../../panels/registry';
import { hasChanges, isLocked, type ViewSetting } from '../../engine/views-model';
import {
  copyTargets,
  type CopyMode,
  type ImportForm,
  type ImportPlan,
  importCategoryList,
  importNeedsConfirm,
  importSource,
  isUnreadableSource,
  type ProjectEntry,
  skippedNames,
  toCopyResult,
} from '../../engine/transfer-model';
import { ConfirmWriteDialog } from './confirm-write-dialog.component';
import { CopyConfigDialog } from './copy-config-dialog.component';
import { ImportScriptureDialog } from './import-scripture-dialog.component';
import { ImportSettingsDialog } from './import-settings-dialog.component';
import { MessageDialog } from './message-dialog.component';

export type TransferKind = 'import' | 'copy' | 'scripture';

type Pending =
  | { kind: 'import'; form: ImportForm; plan: ImportPlan }
  | { kind: 'copy'; projects: string[]; mode: CopyMode; keepVariables: boolean }
  | { kind: 'scripture'; fields: Record<string, unknown>; name: string; doneText: string };

/**
 * The three dialogs behind the Configuration "…" menu that move settings and projects around:
 * Import settings, Copy configuration to other projects and Import scripture (opened from Import
 * settings' project list). They ask before anything is written into another project or to a
 * folder.
 */
export function TransferDialogs({
  t,
  projectId,
  project,
  open,
  onOpen,
  onClose,
  panel,
  savedConfigs,
  onReset,
  onSaved,
}: {
  t: (key: string) => string;
  projectId: string;
  /** The project's short name */
  project: string;
  open: TransferKind | undefined;
  onOpen: (kind: TransferKind) => void;
  onClose: () => void;
  /** The open configuration, its draft and the way into it (for an import into unsaved changes) */
  panel: PanelProps;
  /** The open project's saved configurations */
  savedConfigs: readonly string[];
  onReset: () => void;
  /** Something was written into this project's saved settings: list its configurations again */
  onSaved: () => void;
}) {
  const [projects, setProjects] = useState<ProjectEntry[] | undefined>(undefined);
  const [configsByProject, setConfigsByProject] = useState<Record<string, string[]>>({});
  const requested = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState<Pending | undefined>(undefined);
  const [alert, setAlert] = useState<{ title: string; text: string } | undefined>(undefined);
  const { engine, config } = panel;
  const key = (name: string) => name.toLowerCase();

  const loadProjects = useCallback(async () => {
    try {
      const response: PtxListProjectsResult = await papi.commands.sendCommand(
        'ptxprintPt10.listProjects',
        projectId,
      );
      setProjects(response.ok ? response.projects : []);
      if (!response.ok) setError(response.error);
    } catch (e) {
      setProjects([]);
      setError(String(e));
    }
  }, [projectId]);

  useEffect(() => {
    if (!open) return;
    setError(undefined);
    setPending(undefined);
    requested.current = new Set();
    setProjects(undefined);
    loadProjects();
  }, [open, loadProjects]);

  const loadConfigs = useCallback(
    async (name: string, force?: boolean) => {
      if (!force && requested.current.has(key(name))) return;
      requested.current.add(key(name));
      try {
        const response = await engine('listProjectConfigs', { project: name });
        if (response.ok && Array.isArray(response.configs)) {
          const names = response.configs.map((x: unknown) =>
            x && typeof x === 'object' && 'name' in x ? String(x.name) : '',
          );
          setConfigsByProject((c) => ({ ...c, [key(name)]: names.filter(Boolean) }));
        }
      } catch {
        // The project's configurations stay unknown: its list is empty
      }
    },
    [engine],
  );
  useEffect(() => {
    if (open === 'import' && project) loadConfigs(project);
  }, [open, project, loadConfigs]);

  const configsOf = useCallback(
    (name: string) =>
      key(name) === key(project) ? savedConfigs : (configsByProject[key(name)] ?? undefined),
    [project, savedConfigs, configsByProject],
  );
  const ctx = useMemo(
    () => ({ project, config: config.name, configsOf }),
    [project, config.name, configsOf],
  );
  const failed = (response: PtxEngineResult & { ok: false }) => setError(response.error);

  // #region Import settings

  /** Into the open configuration: PTXprint's changes come back as unsaved changes */
  const importIntoDraft = async (form: ImportForm, plan: ImportPlan) => {
    const result = await engine('importSettings', {
      ...requestFields(config, panel.draft),
      ...importSource(form),
      categories: importCategoryList(form, plan),
    });
    if (!result.ok) {
      if (form.src === 'pdf' && isUnreadableSource(result.error))
        setAlert({ title: t('import_fileError_title'), text: t('import_fileError') });
      else failed(result);
      return;
    }
    const got = importedChanges(result);
    const pairs: Array<[ViewSetting, string]> = [];
    Object.entries(got.settings).forEach(([k, value]) => {
      const setting = SETTINGS_BY_KEY.get(k);
      if (setting && !isLocked(setting, config.locked)) pairs.push([setting, value]);
    });
    const varCount = Object.keys(got.vars).length;
    panel.applyChanges?.({
      settings: pairs,
      extras: varCount ? { vars: mergedVars(panel.draft.extras, got.vars) } : {},
      ...(got.fontFamily ? { fontFamily: got.fontFamily } : {}),
    });
    onClose();
    panel.feedback(
      'info',
      fill(t('import_done'), { project, config: config.name }),
      [
        t('import_done_unsaved'),
        plan.everything ? t('import_done_files') : '',
        result.scriptNotImported === true ? t('import_scriptNotImported') : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  const importWrite = async (form: ImportForm, plan: ImportPlan) => {
    if (plan.mode === 'folder') {
      const result = await engine('exportSettingsFolder', {
        ...importSource(form),
        folder: form.folder.trim(),
        confirmed: true,
      });
      if (!result.ok) {
        if (form.src === 'pdf' && isUnreadableSource(result.error))
          setAlert({ title: t('import_fileError_title'), text: t('import_fileError') });
        else failed(result);
        return;
      }
      onClose();
      panel.feedback('info', fill(t('import_exported'), { folder: String(result.folder ?? '') }));
      return;
    }
    const result = await engine('importSettingsInto', {
      ...importSource(form),
      categories: importCategoryList(form, plan),
      target: { project: form.tgtProject, config: form.tgtConfig.trim() },
      confirmed: true,
    });
    if (!result.ok) {
      if (form.src === 'pdf' && isUnreadableSource(result.error))
        setAlert({ title: t('import_fileError_title'), text: t('import_fileError') });
      else failed(result);
      return;
    }
    if (form.tgtProject.toLowerCase() === project.toLowerCase()) onSaved();
    onClose();
    panel.feedback(
      'info',
      fill(t('import_done'), { project: form.tgtProject, config: String(result.config ?? '') }),
      result.scriptNotImported === true ? t('import_scriptNotImported') : undefined,
    );
  };

  const runImport = async (form: ImportForm, plan: ImportPlan) => {
    setBusy(true);
    setError(undefined);
    try {
      if (plan.mode === 'unsaved') await importIntoDraft(form, plan);
      else await importWrite(form, plan);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      setPending(undefined);
    }
  };

  const askImport = (form: ImportForm, plan: ImportPlan) => {
    if (plan.mode === 'folder' && !form.folder.trim()) {
      onClose();
      panel.feedback('warn', t('import_noFolder'), t('import_noFolderFix'));
      return;
    }
    if (importNeedsConfirm(plan)) setPending({ kind: 'import', form, plan });
    else runImport(form, plan);
  };

  // #endregion

  // #region Copy configuration

  const runCopy = async (p: Extract<Pending, { kind: 'copy' }>) => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await engine('copyConfig', {
        config: config.name,
        targets: p.projects,
        ifExists: p.mode,
        keepVariables: p.keepVariables,
        confirmed: true,
      });
      if (!result.ok) {
        failed(result);
        return;
      }
      const done = toCopyResult(result);
      onClose();
      const lines: string[] = [];
      if (done.copied.length)
        lines.push(
          fill(t('copy_done'), {
            name: config.name,
            projects: done.copied.map((c) => c.project).join(', '),
          }),
        );
      else lines.push(t('copy_none'));
      (['exists', 'locked'] as const).forEach((reason) => {
        const names = skippedNames(done, reason);
        if (names)
          lines.push(fill(t(`copy_skipped_${reason}`), { name: config.name, projects: names }));
      });
      panel.feedback(done.copied.length ? 'info' : 'warn', lines[0], lines.slice(1).join(' '));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      setPending(undefined);
    }
  };

  // #endregion

  // #region Import scripture

  const importedScripture = async (fields: Record<string, unknown>, doneText: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await engine('importScripture', { ...fields, confirmed: true });
      if (!result.ok) {
        if (/Faulty Scripture/i.test(result.error))
          setAlert({ title: t('scripture_failed_title'), text: t('scripture_failed') });
        else setError(result.error);
        return;
      }
      onClose();
      panel.feedback('info', fill(doneText, { name: String(result.project ?? '') }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  // #endregion

  const confirm = (() => {
    if (!pending) return undefined;
    if (pending.kind === 'scripture') {
      const { fields, name, doneText } = pending;
      const file = typeof fields.file === 'string' ? fields.file : '';
      return (
        <ConfirmWriteDialog
          title={fill(t('scripture_confirm_title'), { name })}
          lines={[
            fill(t('scripture_confirm_into'), { name }),
            ...(file ? [fill(t('scripture_confirm_from'), { file })] : []),
            t('scripture_confirm_nothingElse'),
          ]}
          confirmLabel={t('scripture_confirm_go')}
          cancelLabel={t('cancel')}
          busy={busy}
          onConfirm={() => {
            setPending(undefined);
            importedScripture(fields, doneText);
          }}
          onCancel={() => setPending(undefined)}
        />
      );
    }
    if (pending.kind === 'copy') {
      const names = pending.projects.join(', ');
      return (
        <ConfirmWriteDialog
          title={fill(t('copyConfirm_title'), { name: config.name })}
          lines={[
            fill(t('copyConfirm_into'), { projects: names }),
            t(`copyConfirm_${pending.mode}`),
            ...(hasChanges(panel.draft)
              ? [fill(t('copyConfirm_unsaved'), { name: config.name })]
              : []),
            t('copyConfirm_nothingElse'),
          ]}
          confirmLabel={t('copyConfirm_go')}
          cancelLabel={t('cancel')}
          busy={busy}
          onConfirm={() => runCopy(pending)}
          onCancel={() => setPending(undefined)}
        />
      );
    }
    const { form, plan } = pending;
    if (plan.mode === 'folder')
      return (
        <ConfirmWriteDialog
          title={t('importConfirm_folderTitle')}
          lines={[fill(t('importConfirm_folder'), { folder: form.folder.trim() })]}
          confirmLabel={t('importConfirm_folderGo')}
          cancelLabel={t('cancel')}
          busy={busy}
          onConfirm={() => runImport(form, plan)}
          onCancel={() => setPending(undefined)}
        />
      );
    const target = { project: form.tgtProject, config: form.tgtConfig.trim() };
    return (
      <ConfirmWriteDialog
        title={fill(t('importConfirm_title'), target)}
        lines={[
          ...(plan.otherProject ? [fill(t('importConfirm_other'), target)] : []),
          fill(t(plan.replacesExisting ? 'importConfirm_exists' : 'importConfirm_new'), target),
          fill(t('importConfirm_nothingElse'), target),
        ]}
        confirmLabel={t('importConfirm_go')}
        cancelLabel={t('cancel')}
        busy={busy}
        onConfirm={() => runImport(form, plan)}
        onCancel={() => setPending(undefined)}
      />
    );
  })();

  const existing = projects?.map((p) => p.name) ?? [project];
  const bsbInstalled = existing.some((n) => n.toLowerCase() === 'bsb');
  return (
    <>
      {open === 'import' && (
        <ImportSettingsDialog
          t={t}
          ctx={ctx}
          projects={projects}
          loadConfigs={loadConfigs}
          busy={busy}
          error={error}
          onReset={() => {
            onClose();
            onReset();
          }}
          onImportScripture={() => onOpen('scripture')}
          onImport={askImport}
          onCancel={onClose}
        />
      )}
      {open === 'copy' && (
        <CopyConfigDialog
          t={t}
          targets={projects ? copyTargets(projects, project) : undefined}
          busy={busy}
          error={error}
          onCopy={(names, mode, keepVariables) =>
            setPending({ kind: 'copy', projects: names, mode, keepVariables })
          }
          onCancel={onClose}
        />
      )}
      {open === 'scripture' && (
        <ImportScriptureDialog
          t={t}
          existing={existing}
          bsbInstalled={bsbInstalled}
          busy={busy}
          error={error}
          onInstallBsb={() =>
            setPending({
              kind: 'scripture',
              fields: { mode: 'bsb' },
              name: 'BSB',
              doneText: t('scripture_bsbDone'),
            })
          }
          onImport={(file, name) =>
            setPending({
              kind: 'scripture',
              fields: { mode: 'bundle', file, name },
              name,
              doneText: t('scripture_done'),
            })
          }
          onStop={() => papi.commands.sendCommand('ptxprintPt10.cancel', projectId, true)}
          onOpenLink={(url) => window.open(url, '_blank', 'noopener,noreferrer')}
          onCancel={onClose}
        />
      )}
      {confirm}
      {alert && (
        <MessageDialog
          title={alert.title}
          message={alert.text}
          closeLabel={t('message_close')}
          onClose={() => setAlert(undefined)}
        />
      )}
    </>
  );
}
