import { ChevronDown } from 'lucide-react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'platform-bible-react';
import { useEffect, useState } from 'react';
import {
  IMPORT_OPTIONS,
  type ImportContext,
  type ImportForm,
  type ImportPlan,
  importPlan,
  initialImportForm,
  optionOff,
  type ProjectEntry,
} from '../../engine/transfer-model';
import useReturnFocus from './use-return-focus';

const IMPORT_SCRIPTURE_VALUE = '__import__';

/**
 * PTXprint's Import settings window: a source (a PDF or ZIP, or a saved configuration of any
 * project), a target (an external folder, or a project and configuration) and what to import.
 * Import waits, with the reason beside it, until the choices make sense. Mounted only while open.
 */
export function ImportSettingsDialog({
  t,
  ctx,
  projects,
  loadConfigs,
  busy,
  error,
  onReset,
  onImportScripture,
  onImport,
  onCancel,
}: {
  t: (key: string) => string;
  ctx: ImportContext;
  /** Undefined while the projects are loading */
  projects: ProjectEntry[] | undefined;
  /** Asks for a project's saved configurations (the parent keeps them for `ctx.configsOf`) */
  loadConfigs: (project: string) => void;
  busy: boolean;
  error?: string;
  onReset: () => void;
  onImportScripture: () => void;
  onImport: (form: ImportForm, plan: ImportPlan) => void;
  onCancel: () => void;
}) {
  useReturnFocus();
  const [form, setForm] = useState<ImportForm>(() =>
    initialImportForm(ctx.project, ctx.config, ctx.configsOf),
  );
  const set = (patch: Partial<ImportForm>) => setForm({ ...form, ...patch });
  const plan = importPlan(form, ctx);
  let reason = plan.reason ? t(plan.reason) : undefined;
  if (!projects) reason = t('importDlg_loading');
  if (busy) reason = t('importDlg_working');
  const names = projects?.length ? projects.map((p) => p.name) : [ctx.project];
  const configsOf = (project: string) => ctx.configsOf(project) ?? [];

  const projectSelect = (
    value: string,
    id: string,
    onChange: (name: string) => void,
    withImport?: boolean,
  ) => (
    <Select
      value={value}
      disabled={busy}
      onValueChange={(v) => (v === IMPORT_SCRIPTURE_VALUE ? onImportScripture() : onChange(v))}
    >
      <SelectTrigger id={id} className="tw:w-44" aria-label={t('importDlg_project')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {names.map((name) => (
          <SelectItem key={name} value={name}>
            {name}
          </SelectItem>
        ))}
        {withImport && (
          <SelectItem
            id="ptx-import-scripture-item"
            value={IMPORT_SCRIPTURE_VALUE}
            className="tw:text-primary"
          >
            {t('importDlg_importItem')}
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  );
  const pickSource = (name: string) => {
    loadConfigs(name);
    set({ srcProject: name, srcConfig: ctx.configsOf(name)?.[0] ?? '' });
  };
  const pickTarget = (name: string) => {
    loadConfigs(name);
    set({ tgtProject: name, tgtConfig: ctx.configsOf(name)?.[0] ?? 'Default' });
  };
  const tgtConfigs = configsOf(form.tgtProject);
  const srcConfigs = configsOf(form.srcProject);
  // A source project's configurations arrive after it is chosen: then its first one is the default choice
  useEffect(() => {
    setForm((f) => {
      const src = ctx.configsOf(f.srcProject) ?? [];
      return !f.srcConfig && src.length ? { ...f, srcConfig: src[0] } : f;
    });
  }, [ctx, form.srcProject]);

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent
        id="ptx-import-dialog"
        className="tw:flex tw:max-h-[88vh] tw:flex-col tw:sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{t('importDlg_title')}</DialogTitle>
          <DialogDescription className="tw:sr-only">{t('importDlg_description')}</DialogDescription>
        </DialogHeader>
        <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col tw:gap-3 tw:overflow-auto tw:text-sm">
          <fieldset className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-3">
            <legend className="tw:px-1 tw:font-medium">{t('importDlg_source')}</legend>
            <RadioGroup
              value={form.src}
              onValueChange={(v) => set({ src: v === 'pdf' ? 'pdf' : 'config' })}
              className="tw:gap-2"
            >
              <span
                className="tw:inline-flex tw:items-center tw:gap-2"
                title={t('importDlg_src_pdf_tip')}
              >
                <RadioGroupItem id="ptx-import-src-pdf" value="pdf" disabled={busy} />
                <Label htmlFor="ptx-import-src-pdf" className="tw:font-normal">
                  {t('importDlg_src_pdf')}
                </Label>
              </span>
              {form.src === 'pdf' && (
                <Input
                  id="ptx-import-file"
                  aria-label={t('importDlg_file')}
                  className="tw:ms-6 tw:w-[26rem]"
                  autoComplete="off"
                  disabled={busy}
                  value={form.file}
                  onChange={(event) => set({ file: event.target.value })}
                />
              )}
              <span className="tw:inline-flex tw:items-center tw:gap-2">
                <RadioGroupItem id="ptx-import-src-config" value="config" disabled={busy} />
                <Label htmlFor="ptx-import-src-config" className="tw:font-normal">
                  {t('importDlg_src_config')}
                </Label>
              </span>
            </RadioGroup>
            {form.src === 'config' && (
              <div className="tw:ms-6 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                <Label htmlFor="ptx-import-sproj" className="tw:font-normal">
                  {t('importDlg_project')}
                </Label>
                {projectSelect(form.srcProject, 'ptx-import-sproj', pickSource)}
                <Label htmlFor="ptx-import-scfg" className="tw:font-normal">
                  {t('importDlg_config')}
                </Label>
                <Select
                  value={srcConfigs.includes(form.srcConfig) ? form.srcConfig : ''}
                  disabled={busy || srcConfigs.length === 0}
                  onValueChange={(v) => set({ srcConfig: v })}
                >
                  <SelectTrigger id="ptx-import-scfg" className="tw:w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {srcConfigs.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </fieldset>
          <fieldset className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-3">
            <legend className="tw:px-1 tw:font-medium">{t('importDlg_target')}</legend>
            <RadioGroup
              value={form.tgt}
              onValueChange={(v) => set({ tgt: v === 'folder' ? 'folder' : 'prjcfg' })}
              className="tw:gap-2"
            >
              <span
                className="tw:inline-flex tw:items-center tw:gap-2"
                title={t('importDlg_tgt_folder_tip')}
              >
                <RadioGroupItem id="ptx-import-tgt-folder" value="folder" disabled={busy} />
                <Label htmlFor="ptx-import-tgt-folder" className="tw:font-normal">
                  {t('importDlg_tgt_folder')}
                </Label>
              </span>
              {form.tgt === 'folder' && (
                <Input
                  id="ptx-import-folder"
                  aria-label={t('importDlg_folder')}
                  className="tw:ms-6 tw:w-[26rem]"
                  autoComplete="off"
                  disabled={busy}
                  value={form.folder}
                  onChange={(event) => set({ folder: event.target.value })}
                />
              )}
              <span className="tw:inline-flex tw:items-center tw:gap-2">
                <RadioGroupItem id="ptx-import-tgt-prjcfg" value="prjcfg" disabled={busy} />
                <Label htmlFor="ptx-import-tgt-prjcfg" className="tw:font-normal">
                  {t('importDlg_tgt_prjcfg')}
                </Label>
              </span>
            </RadioGroup>
            {form.tgt === 'prjcfg' && (
              <div className="tw:ms-6 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                <Label htmlFor="ptx-import-tproj" className="tw:font-normal">
                  {t('importDlg_project')}
                </Label>
                {projectSelect(form.tgtProject, 'ptx-import-tproj', pickTarget, true)}
                <Label htmlFor="ptx-import-tcfg" className="tw:font-normal">
                  {t('importDlg_config')}
                </Label>
                <Input
                  id="ptx-import-tcfg"
                  className="tw:w-36"
                  autoComplete="off"
                  title={t('importDlg_tgtName_tip')}
                  disabled={busy}
                  value={form.tgtConfig}
                  onChange={(event) => set({ tgtConfig: event.target.value })}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      id="ptx-import-tcfg-list"
                      aria-label={t('importDlg_targetConfigs')}
                      disabled={busy || tgtConfigs.length === 0}
                    >
                      <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {tgtConfigs.map((name) => (
                      <DropdownMenuItem key={name} onSelect={() => set({ tgtConfig: name })}>
                        {name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </fieldset>
          <fieldset className="tw:flex tw:flex-col tw:gap-2 tw:rounded-md tw:border tw:p-3">
            <legend className="tw:px-1 tw:font-medium">{t('importDlg_what')}</legend>
            <span
              className="tw:inline-flex tw:items-center tw:gap-2"
              title={t('importDlg_everything_tip')}
            >
              <Checkbox
                id="ptx-import-all"
                checked={plan.everything}
                disabled={busy || plan.forcedEverything}
                onCheckedChange={(v) => set({ everything: v === true })}
              />
              <Label htmlFor="ptx-import-all" className="tw:font-normal">
                {t('importDlg_everything')}
              </Label>
            </span>
            <p className="tw:text-xs tw:text-muted-foreground">{t('importDlg_everythingNote')}</p>
            {plan.mode === 'unsaved' && (
              <p id="ptx-import-unsaved-note" className="tw:text-xs tw:text-muted-foreground">
                {t('importDlg_unsavedNote')}
              </p>
            )}
            {!plan.everything && (
              <div id="ptx-import-opts" className="tw:grid tw:grid-cols-2 tw:gap-x-4 tw:gap-y-1">
                {IMPORT_OPTIONS.map((option) => {
                  const off = optionOff(option, plan);
                  return (
                    <span
                      key={option.id}
                      className="tw:inline-flex tw:items-center tw:gap-2"
                      title={off ? t('importDlg_filesOff') : t(`importDlg_opt_${option.id}_tip`)}
                    >
                      <Checkbox
                        id={`ptx-import-${option.id}`}
                        checked={!!form.on[option.id] && !off}
                        disabled={busy || off}
                        onCheckedChange={(v) =>
                          set({ on: { ...form.on, [option.id]: v === true } })
                        }
                      />
                      <Label htmlFor={`ptx-import-${option.id}`} className="tw:font-normal">
                        {t(`importDlg_opt_${option.id}`)}
                      </Label>
                    </span>
                  );
                })}
              </div>
            )}
          </fieldset>
          {error && (
            <p id="ptx-import-error" role="alert" className="tw:text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="tw:items-center">
          <Button
            id="ptx-import-reset"
            type="button"
            variant="outline"
            className="tw:sm:me-auto"
            title={t('importDlg_reset_tip')}
            disabled={busy}
            onClick={onReset}
          >
            {t('importDlg_reset')}
          </Button>
          {reason && (
            <span id="ptx-import-why" className="tw:text-xs tw:text-muted-foreground">
              {reason}
            </span>
          )}
          <Button
            id="ptx-import-cancel"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            {t('cancel')}
          </Button>
          <Button
            id="ptx-import-ok"
            type="button"
            disabled={!!reason}
            aria-describedby={reason ? 'ptx-import-why' : undefined}
            onClick={() => onImport(form, plan)}
          >
            {t('importDlg_import')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
