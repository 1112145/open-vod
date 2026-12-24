<script setup lang="ts">
import { Plus } from "@lucide/vue";
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import NewLibraryDialog from "@/components/NewLibraryDialog.vue";
import { Button } from "@/components/ui/button";
import { libraries, libraryPath } from "@/lib/library";
import { isOwner } from "@/lib/session";

defineProps<{ current: string }>();
const route = useRoute();
const router = useRouter();
const adding = ref(false);
const isNeeded = computed(() => isOwner.value || libraries.value.length > 1);

/** Opens the same page of another library. A single video only exists in its own. */
function switchTo(event: Event): void {
  const slug = (event.target as HTMLSelectElement).value;
  // Someone may own one library and only edit the other: the router sorts that out.
  const page = /^\/libraries\/[^/]+\/(api-keys|settings)$/.exec(route.path)?.[1] ?? "videos";
  void router.push(libraryPath(slug, page));
}
</script>

<template>
  <div v-if="isNeeded" class="flex shrink-0 items-center gap-1 md:mb-2">
    <select class="field !w-36 !px-2 font-medium md:!w-full" aria-label="Library" :value="current" @change="switchTo">
      <option v-for="library in libraries" :key="library.id" :value="library.slug">{{ library.name }}</option>
    </select>
    <Button v-if="isOwner" variant="ghost" size="icon" aria-label="Add a library" title="Add a library" @click="adding = true"><Plus class="size-4" /></Button>
    <NewLibraryDialog v-model:open="adding" />
  </div>
</template>
