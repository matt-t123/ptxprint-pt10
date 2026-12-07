/**
 * Where the PDF dialog opens: a window floating over the text, centred, in Simple and Power
 * mode alike, as core's Manage books opens. Extensions cannot show a true modal dialog (core's
 * `showDialog` takes only core dialog types), so this is the nearest real mechanism: core clamps a
 * float to 80% × 85% of the dock; the user can drag it, and it floats in Simple mode too.
 *
 * No PAPI imports, so it can be unit-tested under plain Node.
 */

/** Settings on the left, the PDF on the right: wide enough for both at a readable size */
export const DIALOG_WIDTH = 1200;
export const DIALOG_HEIGHT = 760;

/** Layout for `papi.webViews.openWebView` */
export type DialogLayout = {
  type: 'float';
  position: 'center';
  floatSize: { width: number; height: number };
};

/** The same in both interface modes, so the interface mode is not read */
export function decideDialogLayout(): DialogLayout {
  return {
    type: 'float',
    position: 'center',
    floatSize: { width: DIALOG_WIDTH, height: DIALOG_HEIGHT },
  };
}
