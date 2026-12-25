import { createTransport } from "nodemailer";
import type { AppEnv } from "@open-vod/core";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send: (mail: Mail) => Promise<void>;
}

/** Returns null when the operator configured no mail server. */
export function createMailer(env: Pick<AppEnv, "SMTP_URL" | "SMTP_FROM">): Mailer | null {
  if (!env.SMTP_URL || !env.SMTP_FROM) return null;
  const from = env.SMTP_FROM;
  const transport = createTransport({
    url: env.SMTP_URL,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    // Mails hold only text, so nothing may be read from files or addresses.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    send: async (mail) => {
      await transport.sendMail({ from, ...mail });
    },
  };
}
