<script setup lang="ts">
import { ref, watch } from "vue";
import { useRouter } from "vue-router";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { attempt } from "@/lib/feedback";
import { libraries, libraryPath } from "@/lib/library";

const open = defineModel<boolean>("open", { required: true });
const router = useRouter();
const name = ref("");
const slug = ref("");

watch(open, () => {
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
  }, "Library added");
}
</script>

<template>
  <AppDialog v-model:open="open" title="Add a library" description="For another team, site or customer. Its videos, API keys, embed secret and settings are separate from the others.">
    <form class="space-y-4" @submit.prevent="create">
      <div><label class="label" for="new-library-name">Name</label><input id="new-library-name" v-model="name" class="field" placeholder="Internal training" required maxlength="200" /></div>
      <div>
        <label class="label" for="new-library-slug">Short name</label>
        <input id="new-library-slug" v-model="slug" class="field font-mono" placeholder="internal-training" maxlength="60" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="a-z, 0-9 and single hyphens" />
        <p class="hint">Part of every embed code, so it cannot be changed later. Leave it empty to make it from the name.</p>
      </div>
      <div class="flex justify-end gap-2"><Button variant="outline" @click="open = false">Cancel</Button><Button type="submit">Add library</Button></div>
    </form>
  </AppDialog>
</template>
