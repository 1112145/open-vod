<script setup lang="ts">
import { Table } from "@/components/ui/table";
</script>

<!-- A framed table, for the lists of the dashboard. -->
<template>
  <div class="overflow-hidden rounded-xl bg-card">
    <Table class="[&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_:is(td,th):first-child]:pl-6 [&_:is(td,th):last-child]:pr-6"><slot /></Table>
  </div>
</template>
