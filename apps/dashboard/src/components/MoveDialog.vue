<script setup lang="ts">
import type { Collection } from "@open-vod/sdk";
import { Film, Folder } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import AppDialog from "@/components/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { canMove, collectionTree, describeItems, type Placed } from "@/lib/collections";
import { t } from "@/lib/i18n";

const TOP_LEVEL = "top";

const props = defineProps<{ items: Placed[]; collections: Collection[] }>();
const emit = defineEmits<{ move: [target: string | null] }>();
const open = defineModel<boolean>("open", { required: true });

const places = computed(() => [
  { id: TOP_LEVEL, name: t("Top level"), depth: 0, icon: Film },
  // A collection cannot move into itself, nor into what is in it.
  ...collectionTree(props.collections, props.items.map(({ id }) => id)).map(
    ({ collection: { id, name }, depth }) => ({ id, name, depth: depth + 1, icon: Folder }),
  ),
]);
const chosen = ref(TOP_LEVEL);
const target = computed(() => (chosen.value === TOP_LEVEL ? null : chosen.value));

watch(open, (isOpen) => {
  if (isOpen) chosen.value = props.items[0]?.parentId ?? TOP_LEVEL;
});

function submit(): void {
  open.value = false;
  emit("move", target.value);
}
</script>

<template>
  <AppDialog v-model:open="open" :title="t('Move {items} to', { items: describeItems(items) })">
    <form class="grid gap-6" @submit.prevent="submit">
      <RadioGroup v-model="chosen" class="max-h-80 gap-0 overflow-y-auto rounded-md border p-1" :aria-label="t('Collection')">
        <Label
          v-for="place in places"
          :key="place.id"
          class="cursor-pointer rounded-sm py-2 pr-2 font-normal hover:bg-accent has-data-[state=checked]:bg-accent has-data-[state=checked]:font-medium"
          :style="{ paddingLeft: `${0.5 + place.depth * 1.25}rem` }"
        >
          <RadioGroupItem :value="place.id" />
          <component :is="place.icon" class="size-4 shrink-0" :class="place.icon === Folder && 'fill-amber-300 text-amber-600'" />
          <span class="min-w-0 break-words leading-normal">{{ place.name }}</span>
        </Label>
      </RadioGroup>
      <DialogFooter>
        <Button variant="outline" @click="open = false">{{ t("Cancel") }}</Button>
        <Button type="submit" :disabled="!canMove(items, target, collections)">{{ t("Move here") }}</Button>
      </DialogFooter>
    </form>
  </AppDialog>
</template>
