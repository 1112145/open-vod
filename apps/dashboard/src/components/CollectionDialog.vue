<script setup lang="ts">
import type { Collection } from "@open-vod/sdk";
import { ref, watch } from "vue";
import AppDialog from "@/components/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";
import { t } from "@/lib/i18n";

const props = defineProps<{
  /** The one to rename. Without it, the dialog makes a new one inside `parentId`. */
  collection?: Collection;
  parentId: string | null;
}>();
const emit = defineEmits<{ saved: [] }>();
const open = defineModel<boolean>("open", { required: true });
const { api } = useLibrary();
const name = ref("");

watch(open, (isOpen) => {
  if (isOpen) name.value = props.collection?.name ?? "";
});

async function save(): Promise<void> {
  const { collection, parentId } = props;
  const isSaved = await attempt(() =>
    collection
      ? api.collections.update(collection.id, { name: name.value })
      : api.collections.create({ name: name.value, parentId }),
  );
  if (!isSaved) return;
  open.value = false;
  emit("saved");
}
</script>

<template>
  <AppDialog v-model:open="open" :title="collection ? t('Rename {name}', { name: `&quot;${collection.name}&quot;` }) : t('New collection')">
    <form class="grid gap-6" @submit.prevent="save">
      <Field>
        <FieldLabel for="collection-name">{{ t("Name") }}</FieldLabel>
        <Input id="collection-name" v-model="name" required maxlength="200" />
      </Field>
      <DialogFooter>
        <Button variant="outline" @click="open = false">{{ t("Cancel") }}</Button>
        <Button type="submit">{{ collection ? t("Rename") : t("Create collection") }}</Button>
      </DialogFooter>
    </form>
  </AppDialog>
</template>
