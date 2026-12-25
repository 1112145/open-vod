<script setup lang="ts">
import { ref, watch } from "vue";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ collectionId: string | null }>();
const emit = defineEmits<{ added: [] }>();
const { api } = useLibrary();
const url = ref("");
const title = ref("");
const busy = ref(false);

watch(open, () => {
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
  }, "Video added");
  busy.value = false;
  emit("added");
}
</script>

<template>
  <AppDialog v-model:open="open" title="Add from an address" description="The server fetches the file, so you can close this tab. The address must lead to the video file itself, not to a page that shows it.">
    <form class="space-y-4" @submit.prevent="add">
      <div><label class="label" for="import-url">Address</label><input id="import-url" v-model="url" class="field" type="url" required maxlength="8000" placeholder="https://files.example.com/lesson.mp4" /></div>
      <div><label class="label" for="import-title">Title</label><input id="import-title" v-model="title" class="field" required maxlength="500" /></div>
      <div class="flex justify-end gap-2"><Button variant="outline" @click="open = false">Cancel</Button><Button type="submit" :disabled="busy">Add video</Button></div>
    </form>
  </AppDialog>
</template>
