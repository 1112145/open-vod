/** For people. Goes to stderr, so stdout holds only what a script may want to capture. */
export function say(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** The result itself: a link, a key or a report line. */
export function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

export function formatDate(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
