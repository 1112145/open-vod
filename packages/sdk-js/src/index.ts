export interface OpenVodClientOptions {
  baseUrl: string;
  apiKey?: string;
}

export interface HealthResponse {
  status: string;
}

/** Minimal REST API client skeleton targeting the open-vod /v1 API. */
export class OpenVodClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;

  constructor(options: OpenVodClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
  }

  async health(): Promise<HealthResponse> {
    const response = await fetch(`${this.baseUrl}/healthz`, {
      headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {},
    });
    if (!response.ok) {
      throw new Error(`Health check failed with status ${response.status}`);
    }
    return (await response.json()) as HealthResponse;
  }
}
