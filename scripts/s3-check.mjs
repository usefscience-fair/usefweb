// Uploads a tiny PDF the way the site does (presigned POST) and checks that strangers cannot read it.
// Run by s3-connect.ps1 before the key is saved. Env: S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ORIGIN = 'https://usefscience.org';
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();

export function presignPost({ bucket, region, id, secret, key, now = new Date() }) {
  const date = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = date.slice(0, 8);
  const fields = {
    'Content-Type': 'application/pdf',
    bucket,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${id}/${day}/${region}/s3/aws4_request`,
    'X-Amz-Date': date,
    key,
  };
  const policy = Buffer.from(JSON.stringify({
    expiration: new Date(now.getTime() + 600_000).toISOString(),
    conditions: Object.entries(fields).map(([k, v]) => ({ [k]: v })).concat([['content-length-range', 1, 1000]]),
  })).toString('base64');
  const signingKey = [day, region, 's3', 'aws4_request'].reduce(hmac, `AWS4${secret}`);
  return {
    url: `https://${bucket}.s3.${region}.amazonaws.com/`,
    fields: { ...fields, Policy: policy, 'X-Amz-Signature': hmac(signingKey, policy).toString('hex') },
  };
}

async function main() {
  const e = process.env;
  const key = '_check/loyiha.pdf';
  const { url, fields } = presignPost({
    bucket: e.S3_BUCKET, region: e.S3_REGION, id: e.S3_ACCESS_KEY_ID, secret: e.S3_SECRET_ACCESS_KEY, key,
  });
  const upload = () => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append('file', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }));
    return fetch(url, { method: 'POST', body: form, headers: { Origin: ORIGIN } });
  };
  let res = await upload();
  // A key made seconds ago may not be known to S3 yet.
  for (let i = 0; i < 5 && res.status === 403; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    res = await upload();
  }
  if (!res.ok) {
    const code = (await res.text()).match(/<Code>([^<]*)/)?.[1] ?? '';
    throw new Error(`upload refused: ${res.status} ${code}`);
  }
  if (res.headers.get('access-control-allow-origin') !== ORIGIN) throw new Error(`CORS does not allow ${ORIGIN}`);
  const open = await fetch(url + key);
  if (open.status !== 403) throw new Error(`the file is readable without a link (status ${open.status})`);
  console.log('S3 check passed: upload works, the site is allowed, strangers cannot read files.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(`S3 check failed: ${err.message}`); process.exitCode = 1; });
}
