export interface Chapter {
  start: number;
  title: string;
}

export function chapterAt(chapters: readonly Chapter[], seconds: number): Chapter | null {
  return chapters.findLast(({ start }) => start <= seconds) ?? null;
}

/** Marks on the seek bar where chapters begin. */
export function attachChapterMarks(
  bar: HTMLElement,
  chapters: readonly Chapter[],
): { update: (duration: number) => void } {
  const marks = document.createElement("div");
  marks.className = "chapter-marks";
  bar.append(marks);
  let drawnFor = 0;
  return {
    update: (duration) => {
      if (duration === drawnFor) return;
      drawnFor = duration;
      marks.replaceChildren(
        ...chapters
          .filter(({ start }) => start > 0 && start < duration)
          .map(({ start }) => {
            const mark = document.createElement("span");
            mark.style.left = `${(start / duration) * 100}%`;
            return mark;
          }),
      );
    },
  };
}
