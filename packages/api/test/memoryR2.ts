/** An in-memory stand-in for the slice of R2Bucket the file store uses (put, get, head, delete). */
export function memoryR2() {
  const objects = new Map<string, { bytes: Uint8Array; httpMetadata: { contentType?: string }; customMetadata: Record<string, string>; uploaded: Date }>();
  const meta = (key: string) => {
    const o = objects.get(key)!;
    return { key, size: o.bytes.byteLength, httpMetadata: o.httpMetadata, customMetadata: o.customMetadata, uploaded: o.uploaded, httpEtag: `"${key.length}-${o.bytes.byteLength}"` };
  };
  const bucket = {
    async put(key: string, value: ArrayBuffer | Uint8Array, opts: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> } = {}) {
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      objects.set(key, { bytes, httpMetadata: opts.httpMetadata ?? {}, customMetadata: opts.customMetadata ?? {}, uploaded: new Date() });
      return meta(key);
    },
    async head(key: string) {
      return objects.has(key) ? meta(key) : null;
    },
    async get(key: string) {
      if (!objects.has(key)) return null;
      const bytes = objects.get(key)!.bytes;
      return { ...meta(key), body: new Response(bytes).body };
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects };
}
