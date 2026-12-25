<script setup lang="ts">
import type { Library } from "@open-vod/sdk";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";

const DEFAULT_COLOR = "#4f8cff";

const props = defineProps<{ library: Library }>();
const emit = defineEmits<{ changed: [library: Library] }>();
const { api } = useLibrary();
const color = ref(DEFAULT_COLOR);
watch(
  () => props.library.accentColor,
  (next) => (color.value = next ?? DEFAULT_COLOR),
  { immediate: true },
);

const saveColor = (accentColor: string | null) =>
  attempt(async () => emit("changed", await api.library.update({ accentColor })), "Colour saved");
const removeLogo = () =>
  attempt(async () => emit("changed", await api.library.removeLogo()), "Logo removed");

async function chooseLogo(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    await attempt(async () => emit("changed", await api.library.setLogo(file)), "Logo saved");
  }
  input.value = "";
}
</script>

<template>
  <section class="panel space-y-5 p-5" aria-labelledby="player-title">
    <h2 id="player-title" class="font-medium">Look of the player</h2>
    <div>
      <label class="label" for="accent-color">Colour</label>
      <div class="flex items-center gap-2">
        <input id="accent-color" v-model="color" class="field !w-16 cursor-pointer !px-1" type="color" />
        <Button variant="outline" :disabled="color === (library.accentColor ?? DEFAULT_COLOR)" @click="saveColor(color)">Save colour</Button>
        <Button v-if="library.accentColor" variant="ghost" @click="saveColor(null)">Use the original colour</Button>
      </div>
    </div>
    <div>
      <p class="label">Logo</p>
      <div class="flex flex-wrap items-center gap-2">
        <span v-if="library.logoUrl" class="rounded-md bg-neutral-800 p-2"><img :src="library.logoUrl" alt="Logo" class="max-h-10 max-w-40" /></span>
        <Button as="label" variant="outline" class="cursor-pointer focus-within:ring-2">
          {{ library.logoUrl ? "Replace logo" : "Choose logo" }}
          <input class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo file" @change="chooseLogo" />
        </Button>
        <Button v-if="library.logoUrl" variant="ghost" @click="removeLogo">Remove logo</Button>
      </div>
      <p class="hint">PNG, JPEG or WebP, at most 256 KB. It appears in the top left corner together with the controls, so choose one that is readable on a dark picture.</p>
    </div>
  </section>
</template>
