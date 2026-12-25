<script setup lang="ts">
import type { Collection } from "@open-vod/sdk";
import { Pencil, Trash2 } from "@lucide/vue";
import { computed, ref } from "vue";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { attempt, confirmAction } from "@/lib/feedback";
import { collectionOptions } from "@/lib/format";
import { useLibrary } from "@/lib/library";

const props = defineProps<{ collections: Collection[] }>();
const emit = defineEmits<{ changed: [] }>();
const open = defineModel<boolean>("open", { required: true });

const { api } = useLibrary();
const options = computed(() => collectionOptions(props.collections));
const editing = ref<string | null>(null);
const name = ref("");
const parentId = ref("");

function edit(collection: Collection | null): void {
  editing.value = collection?.id ?? null;
  name.value = collection?.name ?? "";
  parentId.value = collection?.parentId ?? "";
}

async function save(): Promise<void> {
  const body = { name: name.value, parentId: parentId.value || null };
  const id = editing.value;
  const saved = await attempt(() =>
    id ? api.collections.update(id, body) : api.collections.create(body),
  );
  if (!saved) return;
  edit(null);
  emit("changed");
}

async function remove(collection: Collection): Promise<void> {
  const confirmed = await confirmAction({
    title: `Delete "${collection.name}"?`,
    text: "Only an empty collection can be deleted. Videos are not touched.",
    action: "Delete collection",
  });
  if (confirmed && (await attempt(() => api.collections.remove(collection.id)))) emit("changed");
}
</script>

<template>
  <AppDialog v-model:open="open" title="Collections" description="Group videos the way your courses are.">
    <ul v-if="options.length" class="max-h-64 divide-y overflow-y-auto rounded-md border">
      <li v-for="option in options" :key="option.id" class="flex items-center gap-1 px-3 py-1.5 text-sm">
        <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
        <span class="text-xs text-muted-foreground">{{ option.collection.videoCount }}</span>
        <Button variant="ghost" size="icon" :aria-label="`Edit ${option.label}`" @click="edit(option.collection)"><Pencil class="size-4" /></Button>
        <Button variant="ghost" size="icon" :aria-label="`Delete ${option.label}`" @click="remove(option.collection)"><Trash2 class="size-4" /></Button>
      </li>
    </ul>
    <form class="mt-4 space-y-3" @submit.prevent="save">
      <div>
        <label class="label" for="collection-name">{{ editing ? "New name" : "New collection" }}</label>
        <input id="collection-name" v-model="name" class="field" required maxlength="200" />
      </div>
      <div>
        <label class="label" for="collection-parent">Inside</label>
        <select id="collection-parent" v-model="parentId" class="field">
          <option value="">Top level</option>
          <template v-for="option in options" :key="option.id">
            <option v-if="option.id !== editing" :value="option.id">{{ option.label }}</option>
          </template>
        </select>
      </div>
      <div class="flex justify-end gap-2">
        <Button v-if="editing" variant="outline" @click="edit(null)">Cancel</Button>
        <Button type="submit">{{ editing ? "Save" : "Create collection" }}</Button>
      </div>
    </form>
  </AppDialog>
</template>
