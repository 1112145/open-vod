import type { Library, OpenVodClient } from "@open-vod/sdk";
import { ref } from "vue";
import { useRoute } from "vue-router";
import { api, apiOf } from "./api";

const LAST_LIBRARY_KEY = "open-vod:library";

/** Every library that the person may work in, oldest first. */
export const libraries = ref<Library[]>([]);

export async function loadLibraries(): Promise<void> {
  libraries.value = await api.libraries.list();
}

export function rememberLibrary(slug: string): void {
  localStorage.setItem(LAST_LIBRARY_KEY, slug);
}

/** Where to go when an address names no library: the one used last in this browser. */
export function preferredLibrary(): string | undefined {
  const last = localStorage.getItem(LAST_LIBRARY_KEY);
  return (libraries.value.find(({ slug }) => slug === last) ?? libraries.value[0])?.slug;
}

export function libraryPath(slug: string, page: string): string {
  return `/libraries/${encodeURIComponent(slug)}/${page}`;
}

/** The library in the address of the page, for views. They are made anew for every library. */
export function useLibrary(): {
  slug: string;
  api: OpenVodClient;
  path: (page: string) => string;
} {
  const slug = String(useRoute().params.library);
  return { slug, api: apiOf(slug), path: (page) => libraryPath(slug, page) };
}
