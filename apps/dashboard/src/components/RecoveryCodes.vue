<script setup lang="ts">
import { Copy } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/feedback";
import { t } from "@/lib/i18n";

defineProps<{ codes: string[] }>();
defineEmits<{ done: [] }>();
</script>

<template>
  <div>
    <p class="text-sm">
      {{ t("Keep these recovery codes somewhere safe. Each signs you in once when you do not have your device. They are shown only now.") }}
    </p>
    <ul class="mt-3 grid gap-1 rounded-md bg-muted p-3 font-mono text-xs sm:grid-cols-2" data-testid="recovery-codes">
      <li v-for="code in codes" :key="code">{{ code }}</li>
    </ul>
    <div class="mt-4 flex justify-end gap-2">
      <Button variant="outline" @click="copyText(codes.join('\n'), t('Recovery codes'))"><Copy /> {{ t("Copy") }}</Button>
      <Button @click="$emit('done')">{{ t("I saved them") }}</Button>
    </div>
  </div>
</template>
