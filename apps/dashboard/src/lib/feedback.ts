import { ref } from "vue";
import { type Action, toast as sonner } from "vue-sonner";
import { errorText } from "./api";
import { t } from "./i18n";

export function toast(text: string, action?: Action): void {
  // There must be time to use the action.
  sonner.success(text, { action, duration: action ? 8000 : 4000 });
}

export function toastError(error: unknown): void {
  sonner.error(errorText(error), { duration: 8000 });
}

/** Runs an action and shows what went wrong. Returns whether it worked. */
export async function attempt(action: () => Promise<unknown>, success?: string): Promise<boolean> {
  try {
    await action();
    if (success) toast(success);
    return true;
  } catch (error) {
    toastError(error);
    return false;
  }
}

export interface Question {
  title: string;
  text: string;
  action: string;
  answer: (confirmed: boolean) => void;
}

/** The latest question. It outlives its answer, because the dialog fades out with it. */
export const question = ref<Question>();
export const isAsking = ref(false);

/** Asks before something that cannot be undone. */
export function confirmAction(params: Omit<Question, "answer">): Promise<boolean> {
  return new Promise((resolve) => {
    question.value = {
      ...params,
      answer: (confirmed) => {
        isAsking.value = false;
        resolve(confirmed);
      },
    };
    isAsking.value = true;
  });
}

export async function copyText(text: string, what: string): Promise<void> {
  await attempt(() => navigator.clipboard.writeText(text), t("{what} copied", { what }));
}
