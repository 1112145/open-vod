import type { User } from "@open-vod/sdk";
import { computed, ref } from "vue";
import { OpenVodError } from "@open-vod/sdk";
import { api } from "./api";
import { libraries } from "./library";

export const user = ref<User | null>(null);
/** Of the whole instance. */
export const isOwner = computed(() => user.value?.role === "owner");
export const ownsLibrary = (slug: string): boolean =>
  isOwner.value || user.value?.libraryRoles[slug] === "owner";

let loading: Promise<void> | null = null;

/** Asks the server once who is signed in. The cookie itself is invisible to scripts. */
export function loadSession(): Promise<void> {
  loading ??= api.auth
    .session()
    .then((current) => {
      user.value = current;
    })
    .catch((error: unknown) => {
      if (error instanceof OpenVodError && error.status === 401) return;
      loading = null;
      throw error;
    });
  return loading;
}

/** Returns where to go to sign out at the identity provider too. */
export async function signOut(): Promise<string | null> {
  const { redirectUrl } = await api.auth.signOut();
  user.value = null;
  libraries.value = [];
  return redirectUrl;
}
