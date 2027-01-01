<script setup lang="ts">
import type { Collection, Video } from "@open-vod/sdk";
import { Copy, Film, FolderInput } from "@lucide/vue";
import { computed } from "vue";
import { RouterLink } from "vue-router";
import ListTable from "@/components/ListTable.vue";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import VideoStatus from "@/components/VideoStatus.vue";
import { collectionPage, pathText } from "@/lib/collections";
import { copyText } from "@/lib/feedback";
import { formatDate, formatDuration } from "@/lib/format";
import { useLibrary } from "@/lib/library";
import { Phrase, t } from "@/lib/i18n";

const props = defineProps<{
  videos: Video[];
  /** Given where the list spans collections: each video then says where it is. */
  collections?: Collection[];
}>();
defineEmits<{ move: [video: Video]; dragstart: [event: DragEvent, video: Video] }>();
/** The IDs of the chosen videos. */
const selected = defineModel<string[]>("selected", { required: true });
const { path } = useLibrary();

const isAllSelected = computed(() => props.videos.every(({ id }) => selected.value.includes(id)));
function selectAll(): void {
  selected.value = isAllSelected.value ? [] : props.videos.map(({ id }) => id);
}
function toggle(id: string): void {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((other) => other !== id)
    : [...selected.value, id];
}
</script>

<template>
  <ListTable>
    <TableHeader>
      <TableRow>
        <TableHead class="w-0"><Checkbox :aria-label="t('Select all videos')" :model-value="isAllSelected" @update:model-value="selectAll" /></TableHead>
        <TableHead class="w-full">{{ t("Video") }}</TableHead>
        <TableHead>{{ t("Status") }}</TableHead>
        <TableHead>{{ t("Length") }}</TableHead>
        <TableHead>{{ t("Added") }}</TableHead>
        <TableHead><span class="sr-only">{{ t("Actions") }}</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow
        v-for="video in videos"
        :key="video.id"
        data-testid="video-row"
        draggable="true"
        :data-state="selected.includes(video.id) ? 'selected' : undefined"
        @dragstart="$emit('dragstart', $event, video)"
      >
        <TableCell><Checkbox :aria-label="t('Select {name}', { name: video.title })" :model-value="selected.includes(video.id)" @update:model-value="toggle(video.id)" /></TableCell>
        <TableCell class="whitespace-normal">
          <div class="flex items-center gap-3">
            <!-- Inside a row that can be dragged, a link or picture would be dragged on its own. -->
            <RouterLink :to="path(`videos/${video.id}`)" class="shrink-0" draggable="false" tabindex="-1" aria-hidden="true">
              <img v-if="video.posterUrl" :src="video.posterUrl.webp" alt="" loading="lazy" draggable="false" class="h-10 w-18 max-w-none rounded bg-black object-contain" />
              <span v-else class="flex h-10 w-18 items-center justify-center rounded bg-muted"><Film class="size-4 text-muted-foreground" /></span>
            </RouterLink>
            <div class="min-w-32 break-words">
              <RouterLink :to="path(`videos/${video.id}`)" class="font-medium hover:underline" draggable="false">{{ video.title }}</RouterLink>
              <p v-if="collections && video.collectionId" class="text-xs text-muted-foreground">
                <Phrase text="in {place}"><template #place><RouterLink :to="path(collectionPage(video.collectionId))" class="underline hover:text-foreground" draggable="false">{{ pathText(collections, video.collectionId) }}</RouterLink></template></Phrase>
              </p>
            </div>
          </div>
        </TableCell>
        <TableCell><VideoStatus :video="video" /></TableCell>
        <TableCell>{{ formatDuration(video.durationSeconds) }}</TableCell>
        <TableCell class="text-muted-foreground">{{ formatDate(video.createdAt) }}</TableCell>
        <TableCell class="text-right">
          <template v-if="video.version !== null">
            <Button variant="ghost" size="sm" :aria-label="t('Copy the embed URL of {name}', { name: video.title })" @click="copyText(video.embed.url, t('Embed URL'))"><Copy /> {{ t("Embed URL") }}</Button>
            <Button variant="ghost" size="sm" :aria-label="t('Copy the embed code of {name}', { name: video.title })" @click="copyText(video.embed.html, t('Embed code'))"><Copy /> {{ t("Embed code") }}</Button>
          </template>
          <Button variant="ghost" size="icon-sm" :aria-label="t('Move {name}', { name: video.title })" :title="t('Move to…')" @click="$emit('move', video)"><FolderInput /></Button>
        </TableCell>
      </TableRow>
    </TableBody>
  </ListTable>
</template>
