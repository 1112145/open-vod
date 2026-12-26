<script setup lang="ts">
import { ref, watch } from "vue";
import AppDialog from "@/components/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";
import { t } from "@/lib/i18n";

// Not in the template: vue-tsc takes the // of an address there for a comment.
const EXAMPLE = "https://files.example.com/lesson.mp4";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ collectionId: string | null }>();
const emit = defineEmits<{ added: [] }>();
const { api } = useLibrary();
const url = ref("");
const title = ref("");
const busy = ref(false);

watch(open, (isOpen) => {
  if (!isOpen) return;
  url.value = "";
  title.value = "";
});

/** "https://example.com/files/Lesson%201.mp4?sig=…" gives "Lesson 1". */
function titleFrom(address: string): string {
  try {
    const name = decodeURIComponent(new URL(address).pathname.split("/").pop() ?? "");
    return name.replace(/\.[a-z0-9]{2,5}$/i, "");
  } catch {
    return "";
  }
}
watch(url, (next, previous) => {
  // Until someone enters a title of their own.
  if (title.value === titleFrom(previous)) title.value = titleFrom(next);
});

async function add(): Promise<void> {
  busy.value = true;
  await attempt(async () => {
    const video = await api.videos.create({ title: title.value, collectionId: props.collectionId });
    // Without a file to fetch, the empty video would only be in the way.
    await api.videos.importFrom(video.id, { url: url.value.trim() }).catch(async (error: unknown) => {
      await api.videos.remove(video.id).catch(() => undefined);
      throw error;
    });
    open.value = false;
  }, t("Video added"));
  busy.value = false;
  emit("added");
}
</script>

<template>
  <AppDialog v-model:open="open" :title="t('Add from an address')" :description="t('The server fetches the file, so you can close this tab. The address must lead to the video file itself, not to a page that shows it.')">
    <form @submit.prevent="add">
      <FieldGroup>
        <Field>
          <FieldLabel for="import-url">{{ t("Address") }}</FieldLabel>
          <Input id="import-url" v-model="url" type="url" required maxlength="8000" :placeholder="EXAMPLE" />
        </Field>
        <Field>
          <FieldLabel for="import-title">{{ t("Title") }}</FieldLabel>
          <Input id="import-title" v-model="title" required maxlength="500" />
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="open = false">{{ t("Cancel") }}</Button>
          <Button type="submit" :disabled="busy">{{ t("Add video") }}</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
