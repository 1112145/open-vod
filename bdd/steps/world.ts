import { setWorldConstructor } from "@cucumber/cucumber";

export class OpenVodWorld {
  baseUrl = process.env.OPEN_VOD_API_URL ?? "http://localhost:3000";
}

setWorldConstructor(OpenVodWorld);
