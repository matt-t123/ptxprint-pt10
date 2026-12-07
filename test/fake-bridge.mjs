// Stand-in for engine/bridge/ptx_bridge.py used by the unit tests. Behaviour is chosen by the
// request's "command" so one script covers every case.
import { spawn } from 'node:child_process';
import process, { stdin, stdout, stderr, exit } from 'node:process';

let input = '';
stdin.setEncoding('utf8');
stdin.on('data', (chunk) => {
  input += chunk;
});
stdin.on('end', async () => {
  const request = JSON.parse(input.trim());
  const write = (obj) => stdout.write(`${JSON.stringify(obj)}\n`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  switch (request.command) {
    case 'typeset': {
      write({ type: 'progress', stage: 'prepare', message: 'Copying project' });
      stdout.write('This is XeTeX, noise that is not JSON\n');
      write({ type: 'progress', stage: 'typeset', message: 'Typesetting Ruth — page 1' });
      // Emit the result in two chunks split inside a multi-byte character
      const line = Buffer.from(
        `${JSON.stringify({
          type: 'result',
          ok: true,
          pdfPath: 'C:\work\out.pdf',
          pages: 8,
          seconds: 2.9,
          warnings: [{ level: 'warn', message: 'Fonte manquante — ঈ' }],
          // The copy in the export folder (Documents\Paratext exports\<project>\)
          exportPath: String.raw`C:\Docs\Paratext exports\TestProj\TestProj_RUT2-3_2026-12-03_1205.pdf`,
          exportName: 'TestProj_RUT2-3_2026-12-03_1205.pdf',
          exportDir: String.raw`C:\Docs\Paratext exports\TestProj`,
          documentsDir: String.raw`C:\Docs`,
          echo: request,
        })}\n`,
        'utf8',
      );
      const cut = line.indexOf(Buffer.from('ঈ', 'utf8')) + 1;
      stdout.write(line.subarray(0, cut));
      await sleep(30);
      stdout.write(line.subarray(cut));
      break;
    }
    case 'typesetExportFailed':
      // The PDF was made but could not be put in the export folder
      write({
        type: 'result',
        ok: true,
        pdfPath: String.raw`C:\work\run-1\out.pdf`,
        pages: 4,
        seconds: 1.5,
        warnings: [],
        documentsDir: String.raw`C:\Docs`,
        exportError: String.raw`The PDF was made, but it could not be put in Documents\Paratext exports: Access is denied.`,
      });
      break;
    case 'openFolder':
      write({ type: 'result', ok: true, echo: request });
      break;
    case 'copyPdf':
      // A target with "exists" in it is already there
      if (/exists/i.test(request.target) && request.replace !== true)
        write({
          type: 'result',
          ok: false,
          exists: true,
          error: 'There is already a file called “exists.pdf” in that folder.',
        });
      else if (/project/i.test(request.target))
        write({
          type: 'result',
          ok: false,
          error:
            "PTXprint won't save a copy there: it is inside a Paratext project. Choose another folder.",
        });
      else write({ type: 'result', ok: true, savedPath: request.target });
      break;
    case 'noTrailingNewline':
      stdout.write(JSON.stringify({ type: 'result', ok: true, fonts: ['Charis SIL'] }));
      break;
    case 'stderrNote':
      stderr.write('ptx_bridge: could not join a kill-on-close job (Windows error 5)\n');
      write({ type: 'result', ok: true });
      break;
    case 'failure':
      write({ type: 'result', ok: false, error: 'Plain English failure', log: 'xetex log' });
      break;
    case 'crash':
      stderr.write('Traceback (most recent call last):\nValueError: boom\n');
      exit(3);
      break;
    case 'big': {
      // One ~40 MB result line written in 64 KB pieces, like a large PDF sent as base64
      const line = `${JSON.stringify({ type: 'result', ok: true, pdfBase64: 'A'.repeat(40 * 1024 * 1024) })}\n`;
      for (let i = 0; i < line.length; i += 65536) {
        if (!stdout.write(line.slice(i, i + 65536)))
          await new Promise((r) => {
            stdout.once('drain', r);
          });
      }
      break;
    }
    case 'slowWithGrandchild': {
      // Like the real bridge: a child (PTXprint) that has its own long-running work (XeTeX).
      // Detached, because Node otherwise puts it in a job that dies with this process, which
      // Python's subprocess does not.
      const grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
        stdio: 'ignore',
        windowsHide: true,
        detached: true,
      });
      write({ type: 'progress', stage: 'typeset', message: String(grandchild.pid) });
      await sleep(60000);
      break;
    }
    case 'listConfigs':
      // A project with no saved settings and no default font; first use of the engine copy
      write({ type: 'progress', stage: 'prepare', message: 'Preparing PTXprint for first use…' });
      write({
        type: 'result',
        ok: true,
        project: request.projectName,
        configs: [
          { name: 'Draft', fonts: ['Charis SIL'], missingFonts: [], noFont: false, settings: {} },
          {
            name: 'Default',
            fonts: [],
            missingFonts: [],
            saved: false,
            noFont: true,
            settings: {},
          },
        ],
        chapters: { RUT: 4, MAT: 28, bad: 3, MRK: 'x', FRT: 0, XXA: 999, XXB: 1000, GLO: -1 },
      });
      break;
    case 'fontCoverage':
      // A Bengali project: two fonts have every letter
      write({
        type: 'result',
        ok: true,
        characters: 122,
        covering: ['Nirmala UI', 'Nirmala Text'],
        suggested: ['Nirmala UI', 'Nirmala Text'],
        missing: {
          'Lucida Sans Unicode': { count: 68, sample: '।॥ঁংঃঅআই' },
          Arial: { count: 68, sample: '।॥ঁংঃঅআই' },
          Broken: 'not an object',
        },
      });
      break;
    case 'slow':
      write({ type: 'progress', stage: 'typeset', message: 'working' });
      await sleep(60000);
      break;
    case 'slowSave':
      write({ type: 'progress', stage: 'prepare', message: 'saving' });
      await sleep(1500);
      write({ type: 'result', ok: true, config: 'Saved', created: false });
      break;
    case 'deleteConfig':
      // Like the engine: never Default; otherwise only after a moment (so a save queued after waits)
      if (String(request.config).toLowerCase() === 'default') {
        write({ type: 'result', ok: false, error: 'PTXprint never deletes the Default layout.' });
        break;
      }
      await sleep(300);
      write({
        type: 'result',
        ok: true,
        deleted: request.config,
        message: `Deleted configuration “${request.config}”.`,
        echo: { projectName: request.projectName, keys: Object.keys(request).sort() },
      });
      break;
    case 'checkPath':
      if (String(request.path).startsWith('\\\\'))
        write({
          type: 'result',
          ok: false,
          error: 'No network drives.',
          reason: 'No network drives.',
        });
      else write({ type: 'result', ok: true, path: request.path, stored: '${prjdir}/figures' });
      break;
    case 'projectDefaults':
      write({
        type: 'result',
        ok: true,
        copyright: '© 2026 Test',
        fnCallersProject: '',
        fnCallersDefault: 'a,b,c',
        xrCallersProject: '†,‡',
        xrCallersDefault: '†,‡,§,∥,#',
        colophon: '\\pc \\zcopyright\n',
        tabGroups: 'RUT 1SA',
        modules: [],
        pdfAssets: {
          watermarks: [{ name: 'A5-Draft', stored: '${pdfassets}/watermarks/A5-Draft.pdf' }],
          borderArt: [],
        },
        frtTemplates: ['FRTtemplateBasic.txt'],
      });
      break;
    default:
      exit(0);
  }
});
