// Creates the two buckets and their CORS rules. Safe to run again.
import { CreateBucketCommand, PutBucketCorsCommand, type CORSRule } from "@aws-sdk/client-s3";
import { config } from "../src/config.js";
import { s3 } from "../src/storage.js";

async function ensureBucket(name: string) {
  try {
    await s3.send(new CreateBucketCommand({ Bucket: name }));
    console.log(`created bucket ${name}`);
  } catch (err) {
    const code = (err as { name?: string }).name ?? "";
    if (code === "BucketAlreadyOwnedByYou" || code === "BucketAlreadyExists") console.log(`bucket ${name} already exists`);
    else throw err;
  }
}

async function setCors(bucket: string, rules: CORSRule[]) {
  try {
    await s3.send(new PutBucketCorsCommand({ Bucket: bucket, CORSConfiguration: { CORSRules: rules } }));
    console.log(`CORS set on ${bucket}`);
  } catch (err) {
    console.warn(`could not set CORS on ${bucket} (${(err as Error).name}); set this rule in the provider's console:`);
    console.warn(JSON.stringify(rules, null, 2));
  }
}

await ensureBucket(config.s3.privateBucket);
await ensureBucket(config.s3.mediaBucket);

// Browsers upload parts straight to the private bucket and must be able to read each part's ETag.
await setCors(config.s3.privateBucket, [
  { AllowedOrigins: [new URL(config.publicUrl).origin], AllowedMethods: ["PUT"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 3600 },
]);
// Players fetch encrypted segments from whatever page embeds them.
await setCors(config.s3.mediaBucket, [
  { AllowedOrigins: ["*"], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"], MaxAgeSeconds: 86400 },
]);
