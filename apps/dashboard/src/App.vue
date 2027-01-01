<script setup lang="ts">
import { ChartColumn, Film, KeyRound, LogOut, Menu, ScrollText, Settings, Users, X } from "@lucide/vue";
import { type Component, computed, ref, watch } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import FeedbackLayer from "@/components/FeedbackLayer.vue";
import LanguageSwitcher from "@/components/LanguageSwitcher.vue";
import LibrarySwitcher from "@/components/LibrarySwitcher.vue";
import { attempt } from "@/lib/feedback";
import { libraryPath, preferredLibrary } from "@/lib/library";
import { ROLES } from "@/lib/roles";
import { isOwner, ownsLibrary, signOut, user } from "@/lib/session";
import { type Message, t } from "@/lib/i18n";

const route = useRoute();
const router = useRouter();
const showShell = computed(() => user.value !== null && !route.meta.public);

/** The library in the address, or the last one on pages that belong to the whole instance. */
const library = computed(() => String(route.params.library ?? preferredLibrary() ?? ""));
const link = (to: string, label: Message, icon: Component) => ({ to, label, icon });
const links = computed(() => [
  ...(library.value
    ? [
        link(libraryPath(library.value, "videos"), "Videos", Film),
        link(libraryPath(library.value, "analytics"), "Analytics", ChartColumn),
      ]
    : []),
  ...(library.value && ownsLibrary(library.value)
    ? [
        link(libraryPath(library.value, "api-keys"), "API keys", KeyRound),
        link(libraryPath(library.value, "settings"), "Settings", Settings),
      ]
    : []),
  ...(isOwner.value
    ? [
        link("/users", "Users", Users),
        link("/audit-log", "Audit log", ScrollText),
      ]
    : []),
]);

async function leave(): Promise<void> {
  await attempt(async () => {
    const providerUrl = await signOut();
    if (providerUrl) window.location.assign(providerUrl);
    else await router.push("/sign-in");
  });
}

/** Only narrow screens hide the navigation. */
const isOpen = ref(false);
watch(() => route.path, () => (isOpen.value = false));

const displayName = computed(() => user.value?.name || user.value?.email || "");
const initials = computed(() => {
  const words = displayName.value.split(/[\s@._-]+/).filter(Boolean);
  const last = words.length > 1 ? words.at(-1)![0]! : "";
  return ((words[0]?.[0] ?? "") + last).toUpperCase();
});
const linkClass =
  "flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-[0.9375rem] font-medium text-pine-50 hover:bg-pine-700";
</script>

<template>
  <div v-if="showShell" class="min-h-screen md:flex">
    <header class="flex flex-wrap items-center bg-pine-600 px-5 py-2.5 text-white md:sticky md:top-0 md:h-dvh md:w-58 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:gap-5 md:overflow-y-auto md:bg-pine-900 md:px-3.5 md:py-5">
      <RouterLink to="/" class="mr-auto flex min-h-11 items-center gap-2.5 text-[1.0625rem] font-bold md:mr-0 md:px-1.5">
        <img src="/icon.svg" alt="" class="size-[2.125rem] rounded-md outline -outline-offset-1 outline-white/25" />Open VOD
      </RouterLink>
      <button type="button" class="flex size-11 items-center justify-center rounded-lg hover:bg-pine-700 md:hidden" :aria-label="t('Menu')" :aria-expanded="isOpen" @click="isOpen = !isOpen">
        <component :is="isOpen ? X : Menu" class="size-5" />
      </button>
      <div class="w-full flex-col gap-3 pt-3 md:flex md:grow md:gap-4 md:pt-0" :class="isOpen ? 'flex' : 'hidden'">
        <LibrarySwitcher :current="library" />
        <nav class="grid gap-1">
          <RouterLink v-for="item in links" :key="item.to" :to="item.to" :class="linkClass" active-class="bg-white !font-semibold !text-pine-900 hover:bg-white">
            <component :is="item.icon" class="size-5" stroke-width="1.8" />{{ t(item.label) }}
          </RouterLink>
        </nav>
        <div class="grid gap-1 md:mt-auto">
          <RouterLink to="/account" class="flex min-h-13 items-center gap-2.5 rounded-lg border border-pine-500 px-2.5 py-2 hover:bg-pine-700" active-class="bg-pine-700" :title="user!.email">
            <span class="flex size-[2.125rem] shrink-0 items-center justify-center rounded-full bg-pine-100 text-[0.8125rem] font-bold text-pine-900" aria-hidden="true">{{ initials }}</span>
            <span class="min-w-0">
              <span class="block truncate text-sm font-semibold">{{ displayName }}</span>
              <span class="block text-xs text-pine-200 first-letter:uppercase">{{ t(ROLES[user!.role]) }}</span>
            </span>
          </RouterLink>
          <button type="button" :class="linkClass" @click="leave"><LogOut class="size-5" stroke-width="1.8" />{{ t("Sign out") }}</button>
          <LanguageSwitcher class="px-3 py-1.5" />
        </div>
      </div>
    </header>
    <main class="min-w-0 flex-1 p-4 md:p-8"><RouterView :key="String(route.params.library ?? '')" /></main>
  </div>
  <main v-else class="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-10">
    <p class="mb-8 flex items-center gap-2.5 text-[1.0625rem] font-bold"><img src="/icon.svg" alt="" class="size-[2.125rem] rounded-md" />Open VOD</p>
    <RouterView />
    <LanguageSwitcher class="mt-10" />
  </main>
  <FeedbackLayer />
</template>
