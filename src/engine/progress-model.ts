/**
 * The four progress words of the design ("Processing…", "Laying out…", "Making PDF…", "Finishing…")
 * from the bridge's stage and message. No PAPI imports, so it can be unit-tested under plain Node.
 */

export type ProgressWord = 'processing' | 'layingOut' | 'makingPdf' | 'finishing';

export type ProgressStep = { word: ProgressWord; percent: number };

export const PROGRESS_STEPS: Record<ProgressWord, ProgressStep> = {
  processing: { word: 'processing', percent: 25 },
  layingOut: { word: 'layingOut', percent: 55 },
  makingPdf: { word: 'makingPdf', percent: 80 },
  finishing: { word: 'finishing', percent: 100 },
};

/** The bridge says a XeTeX pass ended: the page is laid out, the PDF is being made */
const PASS_FINISHED = /pass finished/i;

/** The step for a progress event; before any event the run is "processing" */
export function progressStep(stage: string | undefined, message?: string): ProgressStep {
  if (stage === 'finish') return PROGRESS_STEPS.finishing;
  if (stage === 'typeset')
    return message && PASS_FINISHED.test(message) ? PROGRESS_STEPS.makingPdf : PROGRESS_STEPS.layingOut;
  return PROGRESS_STEPS.processing;
}
