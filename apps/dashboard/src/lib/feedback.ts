import { reactive, ref } from "vue";
import { errorText } from "./api";

export interface Toast {
  id: number;
  text: string;
  isError: boolean;
}

export const toasts = reactive<Toast[]>([]);
let nextId = 1;

export function toast(text: string, isError = false): void {
  const id = nextId++;
  toasts.push({ id, text, isError });
  setTimeout(() => {
    const index = toasts.findIndex((entry) => entry.id === id);
    if (index >= 0) toasts.splice(index, 1);
  }, isError ? 8000 : 4000);
}

/** Runs an action and shows what went wrong. Returns whether it worked. */
export async function attempt(action: () => Promise<unknown>, success?: string): Promise<boolean> {
  try {
    await action();
    if (success) toast(success);
    return true;
  } catch (error) {
    toast(errorText(error), true);
    return false;
  }
}

export interface Question {
  title: string;
  text: string;
  action: string;
  answer: (confirmed: boolean) => void;
}

export const question = ref<Question | null>(null);

/** Asks before something that cannot be undone. */
export function confirmAction(params: Omit<Question, "answer">): Promise<boolean> {
  return new Promise((resolve) => {
    question.value = {
      ...params,
      answer: (confirmed) => {
        question.value = null;
        resolve(confirmed);
      },
    };
  });
}

export async function copyText(text: string, what: string): Promise<void> {
  await attempt(() => navigator.clipboard.writeText(text), `${what} copied`);
}
