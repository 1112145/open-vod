import { createServer, type AddressInfo } from "node:net";

export interface ReceivedMail {
  to: string[];
  text: string;
}

export interface MailServer {
  url: string;
  mails: ReceivedMail[];
  close: () => Promise<void>;
}

/** Just enough SMTP to receive the mails of an instance. */
export async function startMailServer(): Promise<MailServer> {
  const mails: ReceivedMail[] = [];
  const server = createServer((socket) => {
    let buffer = "";
    let to: string[] = [];
    let isData = false;
    const reply = (line: string): void => void socket.write(`${line}\r\n`);
    reply("220 mail.test ESMTP");
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8").on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        const end = isData ? "\r\n.\r\n" : "\r\n";
        const index = buffer.indexOf(end);
        if (index < 0) return;
        const part = buffer.slice(0, index);
        buffer = buffer.slice(index + end.length);
        if (isData) {
          isData = false;
          // Long lines are folded with "=" at the end (quoted-printable).
          mails.push({ to, text: part.replace(/=\r\n/g, "").replace(/=3D/g, "=") });
          to = [];
          reply("250 Accepted");
        } else if (/^EHLO|^HELO/i.test(part)) reply("250 mail.test");
        else if (/^RCPT TO:/i.test(part)) {
          to.push(/<(.+?)>/.exec(part)![1]!);
          reply("250 OK");
        } else if (/^DATA/i.test(part)) {
          isData = true;
          reply("354 Go on");
        } else if (/^QUIT/i.test(part)) {
          reply("221 Bye");
          socket.end();
        } else reply("250 OK");
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`,
    mails,
    close: () => new Promise((done) => server.close(() => done())),
  };
}
