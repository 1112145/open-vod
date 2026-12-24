<script setup lang="ts">
import type { EmbedSecret, Library, RenditionName } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { api as instanceApi } from "@/lib/api";
import { attempt, confirmAction } from "@/lib/feedback";
import { libraries, useLibrary } from "@/lib/library";

const RENDITIONS: readonly RenditionName[] = ["360p", "480p", "720p", "1080p"];
const router = useRouter();
const { slug, api } = useLibrary();

const library = ref<Library | null>(null);
const name = ref("");
const origins = ref("");
const watermark = ref(true);
const renditions = ref<RenditionName[]>([]);
const secret = ref<EmbedSecret | null>(null);

function show(next: Library): void {
  library.value = next;
  name.value = next.name;
  origins.value = next.allowedOrigins.join("\n");
  watermark.value = next.watermarkEnabled;
  renditions.value = next.renditions;
  libraries.value = libraries.value.map((entry) => (entry.id === next.id ? next : entry));
}
onMounted(() => attempt(async () => show(await api.library.get())));

const save = () =>
  attempt(
    async () =>
      show(
        await api.library.update({
          name: name.value,
          allowedOrigins: origins.value.split(/[\s,]+/).filter(Boolean),
          watermarkEnabled: watermark.value,
          renditions: renditions.value,
        }),
      ),
    "Settings saved",
  );
const reveal = () =>
  attempt(async () => {
    secret.value = await api.library.embedSecret();
  });

async function remove(): Promise<void> {
  const confirmed = await confirmAction({
    title: `Delete the library "${library.value?.name}"?`,
    text: "Its API keys stop working at once, and its embed secret, collections and playback history are lost. This cannot be undone.",
    action: "Delete library",
  });
  if (!confirmed) return;
  await attempt(async () => {
    await instanceApi.libraries.remove(slug);
    libraries.value = libraries.value.filter((entry) => entry.slug !== slug);
    await router.push("/");
  }, "Library deleted");
}
</script>

<template>
  <h1 class="text-2xl font-semibold">Settings</h1>
  <div v-if="library" class="mt-5 max-w-2xl space-y-6">
    <form class="panel space-y-5 p-5" @submit.prevent="save">
      <div>
        <label class="label" for="library-name">Library name</label>
        <input id="library-name" v-model="name" class="field" required maxlength="200" />
        <p class="hint">Embed codes use the short name <code class="font-mono">{{ library.slug }}</code>, which stays the same.</p>
      </div>
      <div>
        <label class="label" for="origins">Sites that may embed the player</label>
        <textarea id="origins" v-model="origins" class="field !h-28 py-2 font-mono text-xs" placeholder="https://learn.example.com" />
        <p class="hint">One address per line, with https:// and without a path. While this is empty, no site can show the player.</p>
      </div>
      <label class="flex items-start gap-2 text-sm">
        <input v-model="watermark" type="checkbox" class="mt-0.5 size-4" />
        <span><span class="font-medium">Show watermarks</span><span class="hint !mt-0.5 block">The text comes from the token of each viewer, such as their email address.</span></span>
      </label>
      <fieldset>
        <legend class="label">Qualities</legend>
        <div class="flex flex-wrap gap-x-5 gap-y-2">
          <label v-for="rendition in RENDITIONS" :key="rendition" class="flex items-center gap-2 text-sm">
            <input v-model="renditions" type="checkbox" class="size-4" :value="rendition" /> {{ rendition }}
          </label>
        </div>
        <p class="hint">For new uploads. A video is never made larger than its source.</p>
      </fieldset>
      <Button type="submit" :disabled="renditions.length === 0">Save</Button>
    </form>

    <section class="panel p-5">
      <h2 class="font-medium">Embed secret</h2>
      <p class="hint !mt-1">
        Your server signs embed tokens with it. Whoever has it can watch every video, so never send it to a browser.
      </p>
      <div v-if="secret" class="mt-4 space-y-3">
        <div><p class="label">Key ID (kid)</p><SecretValue :value="secret.kid" label="Key ID" /></div>
        <div><p class="label">Secret</p><SecretValue :value="secret.secret" label="Embed secret" /></div>
        <div><p class="label">Library</p><SecretValue :value="library.slug" label="Library" /></div>
      </div>
      <Button v-else class="mt-3" variant="outline" @click="reveal">Show secret</Button>
    </section>

    <section v-if="libraries.length > 1" class="panel p-5">
      <h2 class="font-medium">Delete this library</h2>
      <p class="hint !mt-1">Possible once it has no videos and the files of its deleted videos are gone from storage.</p>
      <Button class="mt-3" variant="outline" @click="remove">Delete library</Button>
    </section>
  </div>
</template>
