<script setup lang="ts">
import { CircleUser, Film, KeyRound, LogOut, Settings, Users } from "@lucide/vue";
import { computed } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import FeedbackLayer from "@/components/FeedbackLayer.vue";
import { attempt } from "@/lib/feedback";
import { isOwner, signOut, user } from "@/lib/session";

const route = useRoute();
const router = useRouter();
const showShell = computed(() => user.value !== null && !route.meta.public);

const links = computed(() => [
  { to: "/videos", label: "Videos", icon: Film },
  ...(isOwner.value
    ? [
        { to: "/users", label: "Users", icon: Users },
        { to: "/api-keys", label: "API keys", icon: KeyRound },
        { to: "/settings", label: "Settings", icon: Settings },
      ]
    : []),
]);

async function leave(): Promise<void> {
  if (await attempt(signOut)) await router.push("/sign-in");
}
const linkClass =
  "flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground";
</script>

<template>
  <div v-if="showShell" class="min-h-screen md:flex">
    <aside class="flex shrink-0 items-center gap-1 overflow-x-auto border-b p-3 md:sticky md:top-0 md:h-screen md:w-56 md:flex-col md:items-stretch md:border-b-0 md:border-r">
      <p class="hidden px-3 py-2 text-base font-semibold md:block">open-vod</p>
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
    <main class="min-w-0 flex-1 p-4 md:p-8"><RouterView /></main>
  </div>
  <main v-else class="flex min-h-screen items-center justify-center bg-muted p-4">
    <div class="panel w-full max-w-sm p-6"><RouterView /></div>
  </main>
  <FeedbackLayer />
</template>
