<script setup lang="ts">
import { Copy } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyText } from "@/lib/feedback";
import { t } from "@/lib/i18n";

defineProps<{ value: string; label: string }>();
</script>

<template>
  <div class="flex items-center gap-2">
    <Input class="font-mono text-xs md:text-xs" readonly :model-value="value" :aria-label="label" @focus="($event.target as HTMLInputElement).select()" />
    <Button variant="outline" @click="copyText(value, label)"><Copy /> {{ t("Copy") }}</Button>
  </div>
</template>
