import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export interface ReceivedWebhook {
  headers: IncomingHttpHeaders;
  body: string;
}

export interface WebhookReceiver {
  /** An address that the worker can reach from its container. */
  url: string;
  requests: ReceivedWebhook[];
  /** What it answers with. */
  status: number;
  close: () => Promise<void>;
}

export async function startWebhookReceiver(): Promise<WebhookReceiver> {
  const requests: ReceivedWebhook[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      requests.push({ headers: req.headers, body });
      res.writeHead(receiver.status).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "0.0.0.0", done));
  const receiver: WebhookReceiver = {
    url: `http://host.docker.internal:${(server.address() as AddressInfo).port}/hook?key=abc`,
    requests,
    status: 204,
    close: () => new Promise((done) => server.close(() => done())),
  };
  return receiver;
}
