<script setup lang="ts">
import { ref, watch } from "vue";
import { useRouter } from "vue-router";
import AppDialog from "@/components/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { libraries, libraryPath } from "@/lib/library";
import { t } from "@/lib/i18n";

const open = defineModel<boolean>("open", { required: true });
const router = useRouter();
const name = ref("");
const slug = ref("");

watch(open, (isOpen) => {
  if (!isOpen) return;
  name.value = "";
  slug.value = "";
});

async function create(): Promise<void> {
  await attempt(async () => {
    const library = await api.libraries.create({
      name: name.value,
      slug: slug.value || undefined,
    });
    libraries.value.push(library);
    open.value = false;
    // No site may show its videos yet, so that comes next.
    await router.push(libraryPath(library.slug, "settings"));
  }, t("Library added"));
}
</script>

<template>
  <AppDialog v-model:open="open" :title="t('Add a library')" :description="t('For another team, site or customer. Its videos, API keys, embed secret and settings are separate from the others.')">
    <form @submit.prevent="create">
      <FieldGroup>
        <Field>
          <FieldLabel for="new-library-name">{{ t("Name") }}</FieldLabel>
          <Input id="new-library-name" v-model="name" :placeholder="t('Internal training')" required maxlength="200" />
        </Field>
        <Field>
          <FieldLabel for="new-library-slug">{{ t("Short name") }}</FieldLabel>
          <Input id="new-library-slug" v-model="slug" class="font-mono" placeholder="internal-training" maxlength="60" pattern="[a-z0-9]+(-[a-z0-9]+)*" :title="t('a-z, 0-9 and single hyphens')" />
          <FieldDescription>{{ t("Part of every embed code, so it cannot be changed later. Leave it empty to make it from the name.") }}</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" @click="open = false">{{ t("Cancel") }}</Button>
          <Button type="submit">{{ t("Add library") }}</Button>
        </DialogFooter>
      </FieldGroup>
    </form>
  </AppDialog>
</template>
