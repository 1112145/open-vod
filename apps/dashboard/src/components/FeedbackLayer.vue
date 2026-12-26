<script setup lang="ts">
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { isAsking, question } from "@/lib/feedback";
import { t } from "@/lib/i18n";
</script>

<template>
  <AlertDialog :open="isAsking" @update:open="question?.answer(false)">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ question?.title }}</AlertDialogTitle>
        <AlertDialogDescription>{{ question?.text }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{{ t("Cancel") }}</AlertDialogCancel>
        <Button variant="destructive" @click="question?.answer(true)">{{ question?.action }}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  <Toaster rich-colors />
</template>
