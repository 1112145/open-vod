<script setup lang="ts">
import type { EmbedSecret, Library } from "@open-vod/sdk";
import { onMounted, ref } from "vue";
import SecretValue from "@/components/SecretValue.vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";

const library = ref<Library | null>(null);
const name = ref("");
const origins = ref("");
const watermark = ref(true);
const secret = ref<EmbedSecret | null>(null);

function show(next: Library): void {
  library.value = next;
  name.value = next.name;
  origins.value = next.allowedOrigins.join("\n");
  watermark.value = next.watermarkEnabled;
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
        }),
      ),
    "Settings saved",
  );
const reveal = () =>
  attempt(async () => {
    secret.value = await api.library.embedSecret();
  });
</script>

<template>
  <h1 class="text-2xl font-semibold">Settings</h1>
  <div v-if="library" class="mt-5 max-w-2xl space-y-6">
    <form class="panel space-y-5 p-5" @submit.prevent="save">
      <div><label class="label" for="library-name">Library name</label><input id="library-name" v-model="name" class="field" required maxlength="200" /></div>
      <div>
        <label class="label" for="origins">Sites that may embed the player</label>
        <textarea id="origins" v-model="origins" class="field !h-28 py-2 font-mono text-xs" placeholder="https://learn.example.com" />
        <p class="hint">One address per line, with https:// and without a path. While this is empty, no site can show the player.</p>
      </div>
      <label class="flex items-start gap-2 text-sm">
        <input v-model="watermark" type="checkbox" class="mt-0.5 size-4" />
        <span><span class="font-medium">Show watermarks</span><span class="hint !mt-0.5 block">The text comes from the token of each viewer, such as their email address.</span></span>
      </label>
      <Button type="submit">Save</Button>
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
  </div>
</template>
