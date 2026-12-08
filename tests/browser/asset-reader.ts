import type { Asset } from "../../src/core/protocol";
declare global {
  interface Window { catcherAssetBlob(db: IDBDatabase, asset: Asset): Promise<Blob> }
}
/** Fixture-side schema reader, deliberately independent of production assetStream. */
export function installAssetReader() {
  window.catcherAssetBlob = async (db, asset) => {
    if (asset.data) return asset.data instanceof Blob ? asset.data : new Blob([asset.data], { type: asset.mime });
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (let part = 0; part < (asset.chunks ?? 0); part++) {
      const row = await new Promise<{ data: Uint8Array<ArrayBuffer> }>((resolve, reject) => {
        const r = db.transaction("chunks").objectStore("chunks").get([asset.chunkId!, part]);
        r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
      });
      if (!row) throw Error("Fixture reader missing asset chunk");
      chunks.push(row.data);
    }
    const blob = new Blob(chunks, { type: asset.mime });
    if (blob.size !== asset.bytes) throw Error("Fixture reader byte mismatch");
    return blob;
  };
}
