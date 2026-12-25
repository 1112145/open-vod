<script setup lang="ts">
import { Table } from "@/components/ui/table";
</script>

<!-- A framed table, for the lists of the dashboard. -->
<template>
  <div class="overflow-hidden rounded-lg border bg-card shadow-xs">
    <Table class="[&_td]:px-4 [&_td]:py-3 [&_th]:px-4"><slot /></Table>
  </div>
</template>
