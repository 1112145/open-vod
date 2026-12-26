<script setup lang="ts">
import type { Library } from "@open-vod/sdk";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { attempt } from "@/lib/feedback";
import { useLibrary } from "@/lib/library";
import { t } from "@/lib/i18n";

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
  attempt(async () => emit("changed", await api.library.update({ accentColor })), t("Colour saved"));
const removeLogo = () =>
  attempt(async () => emit("changed", await api.library.removeLogo()), t("Logo removed"));

async function chooseLogo(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    await attempt(async () => emit("changed", await api.library.setLogo(file)), t("Logo saved"));
  }
  input.value = "";
}
</script>

<template>
  <section aria-labelledby="player-title">
    <Card>
      <CardHeader><CardTitle id="player-title">{{ t("Look of the player") }}</CardTitle></CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel for="accent-color">{{ t("Colour") }}</FieldLabel>
            <div class="flex flex-wrap items-center gap-2">
              <Input id="accent-color" v-model="color" class="w-16 cursor-pointer px-1" type="color" />
              <Button variant="outline" :disabled="color === (library.accentColor ?? DEFAULT_COLOR)" @click="saveColor(color)">{{ t("Save colour") }}</Button>
              <Button v-if="library.accentColor" variant="ghost" @click="saveColor(null)">{{ t("Use the original colour") }}</Button>
            </div>
          </Field>
          <Field>
            <FieldTitle>{{ t("Logo") }}</FieldTitle>
            <div class="flex flex-wrap items-center gap-2">
              <span v-if="library.logoUrl" class="rounded-md bg-neutral-800 p-2"><img :src="library.logoUrl" alt="Logo" class="max-h-10 max-w-40" /></span>
              <Button as="label" variant="outline" class="cursor-pointer focus-within:ring-3 focus-within:ring-ring/50">
                {{ library.logoUrl ? t("Replace logo") : t("Choose logo") }}
                <input class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" :aria-label="t('Logo file')" @change="chooseLogo" />
              </Button>
              <Button v-if="library.logoUrl" variant="ghost" @click="removeLogo">{{ t("Remove logo") }}</Button>
            </div>
            <FieldDescription>{{ t("PNG, JPEG or WebP, at most 256 KB. It appears in the top left corner together with the controls, so choose one that is readable on a dark picture.") }}</FieldDescription>
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  </section>
</template>
