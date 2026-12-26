<script setup lang="ts">
import type { Video } from "@open-vod/sdk";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { attempt } from "@/lib/feedback";
import { t } from "@/lib/i18n";
import { languageName, SUGGESTED_LANGUAGES } from "@/lib/languages";
import { useLibrary } from "@/lib/library";

const props = defineProps<{ video: Video }>();
const emit = defineEmits<{ changed: [] }>();
const { api } = useLibrary();
const tag = ref("");
const text = ref("");
const busy = ref(false);

async function save(titles: Record<string, string>, success: string): Promise<boolean> {
  busy.value = true;
  const isSaved = await attempt(() => api.videos.update(props.video.id, { titles }), success);
  busy.value = false;
  emit("changed");
  return isSaved;
}

async function add(): Promise<void> {
  const titles = { ...props.video.titles, [tag.value.trim()]: text.value };
  if (await save(titles, t("Translation saved"))) tag.value = text.value = "";
}
function edit(language: string): void {
  tag.value = language;
  text.value = props.video.titles[language]!;
}
function remove(language: string): Promise<boolean> {
  const { [language]: _old, ...others } = props.video.titles;
  return save(others, t("Translation deleted"));
}
</script>

<template>
  <section aria-labelledby="titles-title">
    <Card>
      <CardHeader>
        <CardTitle id="titles-title">{{ t("Translated names") }}</CardTitle>
        <CardDescription>{{ t("Viewers see the one in their language, and the title above when there is none.") }}</CardDescription>
      </CardHeader>
      <CardContent class="space-y-4">
        <ul v-if="Object.keys(video.titles).length" class="divide-y text-sm">
          <li v-for="(name, key) in video.titles" :key="key" class="flex items-center justify-between gap-2 py-1.5" data-testid="translated-title">
            <span class="min-w-0 break-words">{{ name }} <span class="ml-1 text-xs text-muted-foreground">{{ languageName(key) }}</span></span>
            <span class="flex shrink-0">
              <Button size="sm" variant="ghost" :aria-label="t('Change the name in {language}', { language: languageName(key) })" @click="edit(key)">{{ t("Change") }}</Button>
              <Button size="sm" variant="ghost" :disabled="busy" :aria-label="t('Delete the name in {language}', { language: languageName(key) })" @click="remove(key)">{{ t("Delete") }}</Button>
            </span>
          </li>
        </ul>
        <form class="flex flex-wrap gap-2" @submit.prevent="add">
          <Input v-model="tag" class="w-24" list="title-languages" required maxlength="35" placeholder="vi" :aria-label="t('Translate into')" />
          <datalist id="title-languages">
            <option v-for="suggestion in SUGGESTED_LANGUAGES" :key="suggestion" :value="suggestion">{{ languageName(suggestion) }}</option>
          </datalist>
          <Input v-model="text" class="min-w-40 flex-1" required maxlength="500" :placeholder="t('Translated name')" :aria-label="t('Translated name')" />
          <Button type="submit" variant="outline" :disabled="busy">{{ t("Save translation") }}</Button>
        </form>
      </CardContent>
    </Card>
  </section>
</template>
