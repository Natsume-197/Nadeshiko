import type { ModelProblem } from '@brigadasos/nadeshiko-shared/saidWords';
import type { Prompt, PromptWord } from '@app/services/admin/modelPrompts';
import { config } from '@config/config';

/** Asks our model, which runs on a GPU of Modal (`modal/word_model.py`). Its keys only call it: they open nothing of ours,
 * and nothing of ours is sent but sentences of subtitles and words of the dictionary. */

/** Long enough for the GPU to start and for another server that is asking it to finish. */
const LONGEST_MS = 10 * 60_000;

export const isModelConnected = () =>
  Boolean(config.WORD_MODEL_URL && config.WORD_MODEL_KEY && config.WORD_MODEL_SECRET);

/** It did not answer, and no title is to blame for it. */
export class ModelProblemError extends Error {
  constructor(
    readonly problem: ModelProblem,
    detail: string,
  ) {
    super(`The model did not answer: ${detail}`);
  }
}

/** The answers in the order of the questions, as they came. */
export async function askModel(
  version: string,
  questions: { items: readonly Prompt[]; dictionary: readonly PromptWord[] },
  signal?: AbortSignal,
): Promise<unknown> {
  const url = new URL(config.WORD_MODEL_URL);
  const init = {
    headers: {
      'content-type': 'application/json',
      'modal-key': config.WORD_MODEL_KEY,
      'modal-secret': config.WORD_MODEL_SECRET,
    },
    redirect: 'manual',
    signal: AbortSignal.any([AbortSignal.timeout(LONGEST_MS), ...(signal ? [signal] : [])]),
  } as const;
  const body = JSON.stringify({
    items: questions.items.map(({ s, opts, ja, en, who }) => ({ s, opts, ja, en, who })),
    dictionary: questions.dictionary,
  });
  let response: Response;
  let said: { version?: unknown; answers?: unknown };
  try {
    response = await fetch(url, { ...init, method: 'POST', body });
    // After 150 seconds Modal says where the answer will be. The keys go nowhere else.
    while (response.status === 303) {
      const next = new URL(response.headers.get('location') ?? '', url);
      if (next.origin !== url.origin) throw new Error(`It sent us to ${next.origin}`);
      response = await fetch(next, init);
    }
    if (response.status === 401 || response.status === 403) {
      throw new ModelProblemError('key', `it does not take our key (${response.status})`);
    }
    if (!response.ok) throw new Error(`status ${response.status}`);
    said = (await response.json()) as typeof said;
  } catch (error) {
    throw error instanceof ModelProblemError ? error : new ModelProblemError('offline', String(error));
  }
  if (said?.version !== version) throw new ModelProblemError('offline', `it is ${said?.version}, not ${version}`);
  return said.answers;
}
