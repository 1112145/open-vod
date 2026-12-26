<script setup lang="ts">
import { EllipsisVertical, FolderInput, Pencil, Trash2 } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/lib/i18n";

defineProps<{ name: string }>();
defineEmits<{ rename: []; move: []; remove: [] }>();
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon-sm" :aria-label="t('Actions for {name}', { name })"><EllipsisVertical /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem @select="$emit('rename')"><Pencil /> {{ t("Rename") }}</DropdownMenuItem>
      <DropdownMenuItem @select="$emit('move')"><FolderInput /> {{ t("Move to…") }}</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" @select="$emit('remove')"><Trash2 /> {{ t("Delete") }}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
