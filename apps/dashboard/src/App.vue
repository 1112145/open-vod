<script setup lang="ts">
import { ChartColumn, CircleUser, Film, KeyRound, LogOut, ScrollText, Settings, Users } from "@lucide/vue";
import { computed } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import FeedbackLayer from "@/components/FeedbackLayer.vue";
import LibrarySwitcher from "@/components/LibrarySwitcher.vue";
import { Card, CardContent } from "@/components/ui/card";
import { attempt } from "@/lib/feedback";
import { libraryPath, preferredLibrary } from "@/lib/library";
import { isOwner, ownsLibrary, signOut, user } from "@/lib/session";

const route = useRoute();
const router = useRouter();
const showShell = computed(() => user.value !== null && !route.meta.public);

/** The library in the address, or the last one on pages that belong to the whole instance. */
const library = computed(() => String(route.params.library ?? preferredLibrary() ?? ""));
const links = computed(() => [
  ...(library.value
    ? [
        { to: libraryPath(library.value, "videos"), label: "Videos", icon: Film },
        { to: libraryPath(library.value, "analytics"), label: "Analytics", icon: ChartColumn },
      ]
    : []),
  ...(library.value && ownsLibrary(library.value)
    ? [
        { to: libraryPath(library.value, "api-keys"), label: "API keys", icon: KeyRound },
        { to: libraryPath(library.value, "settings"), label: "Settings", icon: Settings },
      ]
    : []),
  ...(isOwner.value
    ? [
        { to: "/users", label: "Users", icon: Users },
        { to: "/audit-log", label: "Audit log", icon: ScrollText },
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
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          :class="linkClass"
          active-class="bg-accent !text-foreground font-medium"
        >
          <component :is="link.icon" class="size-4" /> {{ link.label }}
        </RouterLink>
      </nav>
      <div class="ml-auto flex gap-1 md:ml-0 md:mt-auto md:flex-col">
        <RouterLink to="/account" :class="linkClass" :title="user!.email" active-class="bg-accent">
          <CircleUser class="size-4 shrink-0" /> <span class="hidden truncate md:block">{{ user!.email }}</span>
        </RouterLink>
        <button type="button" :class="linkClass" @click="leave"><LogOut class="size-4" /> Sign out</button>
      </div>
    </aside>
    <main class="min-w-0 flex-1 p-4 md:p-8"><RouterView :key="String(route.params.library ?? '')" /></main>
  </div>
  <main v-else class="flex min-h-screen items-center justify-center bg-muted p-4">
    <Card class="w-full max-w-sm"><CardContent><RouterView /></CardContent></Card>
  </main>
  <FeedbackLayer />
</template>
