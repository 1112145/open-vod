<script setup lang="ts">
import type { Collection } from "@open-vod/sdk";
import { RouterLink } from "vue-router";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { collectionPage, pathTo } from "@/lib/collections";
import { useLibrary } from "@/lib/library";
import { t } from "@/lib/i18n";

/** The way from the top level to a collection, as links. */
defineProps<{
  collections: Collection[];
  id: string | null;
  /** More attributes for the link to a collection, or to the top level. */
  linkAttrs?: (id: string | null) => Record<string, unknown>;
}>();
const { path } = useLibrary();
const linkClass = "-mx-1 rounded-sm px-1 data-over:bg-primary data-over:text-primary-foreground";
</script>

<template>
  <Breadcrumb>
    <BreadcrumbList>
      <BreadcrumbItem>
        <BreadcrumbLink as-child><RouterLink :to="path('videos')" :class="linkClass" v-bind="linkAttrs?.(null)">{{ t("Videos") }}</RouterLink></BreadcrumbLink>
      </BreadcrumbItem>
      <template v-for="collection in pathTo(collections, id)" :key="collection.id">
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbLink as-child><RouterLink :to="path(collectionPage(collection.id))" :class="linkClass" v-bind="linkAttrs?.(collection.id)">{{ collection.name }}</RouterLink></BreadcrumbLink>
        </BreadcrumbItem>
      </template>
    </BreadcrumbList>
  </Breadcrumb>
</template>
