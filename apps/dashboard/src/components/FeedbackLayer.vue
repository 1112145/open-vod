<script setup lang="ts">
import { computed } from "vue";
import AppDialog from "@/components/ui/AppDialog.vue";
import { Button } from "@/components/ui/button";
import { question, toasts } from "@/lib/feedback";

const open = computed({
  get: () => question.value !== null,
  set: (value) => {
    if (!value) question.value?.answer(false);
  },
});
</script>

<template>
  <AppDialog v-model:open="open" :title="question?.title ?? ''" :description="question?.text">
    <div class="flex justify-end gap-2">
      <Button variant="outline" @click="question?.answer(false)">Cancel</Button>
      <Button variant="destructive" @click="question?.answer(true)">{{ question?.action }}</Button>
    </div>
  </AppDialog>
  <div class="fixed bottom-4 right-4 z-60 flex w-80 max-w-[calc(100%-2rem)] flex-col gap-2" aria-live="polite">
    <p
      v-for="entry in toasts"
      :key="entry.id"
      class="rounded-md px-4 py-3 text-sm shadow-lg"
      :class="entry.isError ? 'bg-destructive text-destructive-foreground' : 'bg-primary text-primary-foreground'"
    >
      {{ entry.text }}
    </p>
  </div>
</template>
