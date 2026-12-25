import { partSizeFor, type Video } from "@open-vod/sdk";
import AwsS3 from "@uppy/aws-s3";
import Uppy from "@uppy/core";
import { computed, reactive } from "vue";
import { apiOf, errorText } from "./api";
import { toastError } from "./feedback";

/** An upload goes on in its own library while the person works in another one. */
type UploadMeta = { library: string; videoId: string; uploadId: string };

export interface ActiveUpload {
  fileId: string;
  videoId: string;
  filename: string;
  percent: number;
  error: string | null;
}

/** Uploads of this browser tab, by video. */
export const activeUploads = reactive(new Map<string, ActiveUpload>());
export const isUploading = computed(() =>
  [...activeUploads.values()].some((upload) => upload.error === null),
);

const uppy = new Uppy<UploadMeta, Record<string, never>>({
  autoProceed: true,
  allowMultipleUploadBatches: true,
  // The same file may be the source of two videos, so our own upload ID tells files apart.
  onBeforeFileAdded: (file) => ({ ...file, id: file.meta.uploadId }),
});

// Bytes go straight to storage. The API only signs the parts and opens and closes the upload.
uppy.use(AwsS3<UploadMeta, Record<string, never>>, {
  shouldUseMultipart: true,
  limit: 4,
  getChunkSize: ({ size }) => partSizeFor(size),
  createMultipartUpload: (file) => ({ uploadId: file.meta.uploadId, key: file.meta.videoId }),
  signPart: async ({ meta }, { uploadId, partNumber }) => {
    const [part] = await apiOf(meta.library).uploads.signParts(uploadId, { partNumbers: [partNumber] });
    return { method: "PUT", url: part!.url };
  },
  listParts: async ({ meta }, { uploadId }) => {
    const { parts = [] } = await apiOf(meta.library).uploads.get(uploadId!);
    return parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag, Size: p.size }));
  },
  completeMultipartUpload: async ({ meta }, { uploadId }) => {
    await apiOf(meta.library).uploads.complete(uploadId);
    return {};
  },
  // A lost connection must not throw away what is already uploaded; `cancelUpload` aborts.
  abortMultipartUpload: () => undefined,
});

uppy.on("upload-progress", (file, progress) => {
  const upload = file && activeUploads.get(file.meta.videoId);
  if (upload && progress.bytesTotal) {
    upload.percent = Math.floor((progress.bytesUploaded / progress.bytesTotal) * 100);
  }
});
uppy.on("upload-success", (file) => {
  if (!file) return;
  activeUploads.delete(file.meta.videoId);
  uppy.removeFile(file.id);
});
uppy.on("upload-error", (file, error) => {
  const upload = file && activeUploads.get(file.meta.videoId);
  if (upload) upload.error = errorText(error);
});

window.addEventListener("beforeunload", (event) => {
  if (isUploading.value) event.preventDefault();
});

/** Uploads a source file for a video, continuing an upload that was interrupted. */
export async function uploadSource(library: string, video: Video, file: File): Promise<void> {
  const open = video.upload;
  let resume = false;
  if (open) {
    if (open.fileSize !== file.size || open.filename !== file.name) {
      throw new Error(
        `The unfinished upload is of "${open.filename}". Choose that file to continue, or cancel the upload first`,
      );
    }
    resume = true;
  }
  const upload =
    open ??
    (await apiOf(library).uploads.open(video.id, {
      filename: file.name,
      fileSize: file.size,
      ...(file.type ? { contentType: file.type } : {}),
    }));
  if (uppy.getFile(upload.id)) uppy.removeFile(upload.id);
  activeUploads.set(video.id, {
    fileId: upload.id,
    videoId: video.id,
    filename: file.name,
    percent: 0,
    error: null,
  });
  uppy.addFile({
    name: file.name,
    type: file.type,
    data: file,
    meta: { library, videoId: video.id, uploadId: upload.id },
    ...(resume ? { s3Multipart: { uploadId: upload.id, key: video.id } } : {}),
  } as Parameters<typeof uppy.addFile>[0]);
}

/** Creates one video per file and starts uploading. */
export async function uploadNewVideos(
  library: string,
  files: readonly File[],
  collectionId: string | null,
): Promise<void> {
  for (const file of files) {
    try {
      const title = file.name.replace(/\.[^.]+$/, "").normalize("NFC") || file.name;
      const video = await apiOf(library).videos.create({ title, collectionId });
      await uploadSource(library, video, file);
    } catch (error) {
      toastError(`${file.name}: ${errorText(error)}`);
    }
  }
}

export function retryUpload(videoId: string): void {
  const upload = activeUploads.get(videoId);
  if (!upload) return;
  upload.error = null;
  void uppy.retryUpload(upload.fileId);
}

/** Stops an upload and deletes the parts that are in storage. */
export async function cancelUpload(
  library: string,
  videoId: string,
  uploadId: string,
): Promise<void> {
  if (uppy.getFile(uploadId)) uppy.removeFile(uploadId);
  activeUploads.delete(videoId);
  await apiOf(library).uploads.abort(uploadId);
}
