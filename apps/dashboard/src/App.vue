<script setup lang="ts">
import { ChartColumn, CircleUser, Film, KeyRound, LogOut, ScrollText, Settings, Users } from "@lucide/vue";
import { type Component, computed } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import FeedbackLayer from "@/components/FeedbackLayer.vue";
import LanguageSwitcher from "@/components/LanguageSwitcher.vue";
import LibrarySwitcher from "@/components/LibrarySwitcher.vue";
import { Card, CardContent } from "@/components/ui/card";
import { attempt } from "@/lib/feedback";
import { libraryPath, preferredLibrary } from "@/lib/library";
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
const linkClass =
  "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground";
</script>

<template>
  <div v-if="showShell" class="min-h-screen md:flex">
    <aside class="flex shrink-0 items-center gap-1 overflow-x-auto border-b p-3 md:sticky md:top-0 md:h-screen md:w-56 md:flex-col md:items-stretch md:border-b-0 md:border-r">
      <p class="hidden px-3 py-2 text-base font-semibold md:block">open-vod</p>
      <LibrarySwitcher :current="library" />
      <nav class="flex gap-1 md:flex-col">
        <RouterLink
          v-for="item in links"
          :key="item.to"
          :to="item.to"
          :class="linkClass"
          active-class="bg-accent !text-foreground font-medium"
        >
          <component :is="item.icon" class="size-4" /> {{ t(item.label) }}
        </RouterLink>
      </nav>
      <div class="ml-auto flex gap-1 md:ml-0 md:mt-auto md:flex-col">
        <LanguageSwitcher class="w-32 md:mb-1 md:w-full" />
        <RouterLink to="/account" :class="linkClass" :title="user!.email" active-class="bg-accent">
          <CircleUser class="size-4 shrink-0" /> <span class="hidden truncate md:block">{{ user!.email }}</span>
        </RouterLink>
        <button type="button" :class="linkClass" @click="leave"><LogOut class="size-4" /> {{ t("Sign out") }}</button>
      </div>
    </aside>
    <main class="min-w-0 flex-1 p-4 md:p-8"><RouterView :key="String(route.params.library ?? '')" /></main>
  </div>
  <main v-else class="flex min-h-screen flex-col items-center justify-center gap-4 bg-muted p-4">
    <Card class="w-full max-w-sm"><CardContent><RouterView /></CardContent></Card>
    <LanguageSwitcher class="bg-background" />
  </main>
  <FeedbackLayer />
</template>
