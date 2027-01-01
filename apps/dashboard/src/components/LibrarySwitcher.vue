<script setup lang="ts">
import { Plus } from "@lucide/vue";
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import NewLibraryDialog from "@/components/NewLibraryDialog.vue";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { libraries, libraryPath } from "@/lib/library";
import { isOwner } from "@/lib/session";
import { t } from "@/lib/i18n";

defineProps<{ current: string }>();
const route = useRoute();
const router = useRouter();
const adding = ref(false);
const isNeeded = computed(() => isOwner.value || libraries.value.length > 1);

/** Opens the same page of another library. A single video only exists in its own. */
function switchTo(slug: string): void {
  // Someone may own one library and only edit the other: the router sorts that out.
  const page = /^\/libraries\/[^/]+\/(api-keys|settings)$/.exec(route.path)?.[1] ?? "videos";
  void router.push(libraryPath(slug, page));
}
</script>

<template>
  <div v-if="isNeeded" class="flex shrink-0 items-center gap-1 *:data-[slot=native-select-wrapper]:flex-1">
    <NativeSelect class="h-11 border-transparent font-semibold text-foreground" :aria-label="t('Library')" :model-value="current" @update:model-value="switchTo(String($event))">
      <NativeSelectOption v-for="library in libraries" :key="library.id" :value="library.slug">{{ library.name }}</NativeSelectOption>
    </NativeSelect>
    <Button v-if="isOwner" variant="ghost" size="icon" class="text-pine-50 hover:bg-pine-700 hover:text-white" :aria-label="t('Add a library')" :title="t('Add a library')" @click="adding = true"><Plus /></Button>
    <NewLibraryDialog v-model:open="adding" />
  </div>
</template>
