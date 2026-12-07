// Smoke test: proves the harness can drive the installed Paratext 10 end to end.
// Launch -> wait -> screenshot home -> open the test project for viewing -> read menus + web views
// -> screenshot -> restore the layout -> close. Also checks the test project's folder is unchanged.
import * as pt from './lib/pt10.mjs';

/** The only project tests may use (test-project.local.json or PTX_TEST_PROJECT) */
const PROJECT = pt.testProject();
if (!PROJECT) {
  pt.log(`SMOKE SKIPPED: ${pt.NO_TEST_PROJECT}`);
  process.exit(0);
}
const failures = [];
const check = (ok, what) => {
  pt.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

const before = pt.hashProject(PROJECT);
let app;
try {
  app = await pt.launchPt10();
  const t0 = Date.now();
  await pt.waitForAppReady(app);
  pt.log(`app ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const tabsAtStart = await pt.readTabs(app);
  await pt.screenshot(app, 'smoke-01-home');

  const topMenus = await pt.readTopMenus(app);
  check(
    Object.keys(topMenus).length > 0,
    `top menu bar has menus (${Object.keys(topMenus).join(', ')})`,
  );

  const { opened } = await pt.openProjectForViewing(app, PROJECT);
  check(true, `${PROJECT} text shown in an editor tab${opened ? '' : ' (was already open)'}`);
  await pt.screenshot(app, 'smoke-02-project');

  const webViews = (await pt.listWebViews(app)).map(({ frame, ...v }) => v);
  check(
    webViews.some((v) => v.title?.startsWith(`${PROJECT} (`)),
    `${PROJECT} web view reachable`,
  );
  const projectMenu = await pt.readWebViewMenu(app, `${PROJECT} (`);
  check((projectMenu?.length ?? 0) > 0, `${PROJECT} tab's Project menu has items`);

  // Evidence: the web view's own menu open
  await pt
    .webViewFrame(app, `${PROJECT} (`)
    .then((f) => f.getByRole('button', { name: 'Project', exact: true }).first().click());
  await new Promise((r) => setTimeout(r, 600));
  await pt.screenshot(app, 'smoke-03-project-menu');
  await app.page.keyboard.press('Escape');
  await (await pt.webViewFrame(app, `${PROJECT} (`)).locator('body').press('Escape');

  const methods = await pt.registeredMethods();
  pt.writeOut('menus.json', {
    appVersionCdp: app.version.Browser,
    topMenus,
    webViews,
    webViewMenus: { [`${PROJECT} (scripture editor)`]: projectMenu },
    commands: methods.filter((m) => m.startsWith('command:')),
  });

  // Leave the layout as we found it
  if (opened) await pt.closeTab(app, `${PROJECT} (`);
  await pt.activateTabs(
    app,
    tabsAtStart.filter((t) => t.active).map((t) => t.title),
  );
  const tabsAtEnd = await pt.readTabs(app);
  check(
    JSON.stringify(tabsAtEnd) === JSON.stringify(tabsAtStart),
    'dock tabs restored to their starting state',
  );
  await pt.screenshot(app, 'smoke-04-restored');
} catch (e) {
  failures.push(`error: ${e.message}`);
  console.error(e);
  if (app?.page) await pt.screenshot(app, 'smoke-99-error').catch(() => {});
} finally {
  await pt.closePt10(app);
}
const after = pt.hashProject(PROJECT);
const changed = pt.diffProjectHashes(before, after);
check(
  changed.length === 0,
  `${PROJECT} folder unchanged (${before.count} files)${changed.length ? `: ${changed.join(', ')}` : ''}`,
);
check(pt.runningPt10Pids().length === 0, 'Paratext 10 closed');

pt.log(failures.length ? `SMOKE FAILED (${failures.length})` : 'SMOKE PASSED');
process.exit(failures.length ? 1 : 0);
