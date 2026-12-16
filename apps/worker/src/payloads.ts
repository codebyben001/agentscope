export interface PayloadStore {
  put(key: string, body: string): Promise<void>;
  get(key: string): Promise<string | null>;
}

export class MemoryPayloadStore implements PayloadStore {
  private readonly objects = new Map<string, string>();

  async put(key: string, body: string): Promise<void> {
    this.objects.set(key, body);
  }

  async get(key: string): Promise<string | null> {
    return this.objects.get(key) ?? null;
  }
}

export class R2PayloadStore implements PayloadStore {
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, body: string): Promise<void> {
    await this.bucket.put(key, body, {
      httpMetadata: { contentType: "application/json" },
    });
  }

  async get(key: string): Promise<string | null> {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return object.text();
  }
}
