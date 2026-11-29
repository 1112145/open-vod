export interface QueueConfig {
  name: string;
  deadLetter: string;
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  retryDelayMax: number;
  warningQueueSize: number;
}

/** Queue definitions derived from ADR 0002 (pg-boss job queue). */
export const WORKER_QUEUES: readonly QueueConfig[] = [
  {
    name: "probe",
    deadLetter: "probe.dlq",
    retryLimit: 3,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 300,
    warningQueueSize: 100,
  },
  {
    name: "transcode",
    deadLetter: "transcode.dlq",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 600,
    warningQueueSize: 50,
  },
  {
    name: "package",
    deadLetter: "package.dlq",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 600,
    warningQueueSize: 50,
  },
  {
    name: "image",
    deadLetter: "image.dlq",
    retryLimit: 3,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 300,
    warningQueueSize: 100,
  },
  {
    name: "webhook",
    deadLetter: "webhook.dlq",
    retryLimit: 8,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 3600,
    warningQueueSize: 200,
  },
];
