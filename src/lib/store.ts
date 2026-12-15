import { firestoreStore, isFirebaseConfigured } from "./store-firestore";
import { libsqlStore } from "./store-libsql";
import { StoreException, type BadmintonStore } from "./store-types";

export { StoreException };

export function getStore(): BadmintonStore {
  return isFirebaseConfigured() ? firestoreStore : libsqlStore;
}

export function handleStoreError(err: unknown): Response {
  if (err instanceof StoreException) {
    return Response.json(
      {
        error: err.message,
        ...(err.needsPin ? { needsPin: true } : {}),
      },
      { status: err.status }
    );
  }
  return Response.json(
    { error: err instanceof Error ? err.message : "Internal server error" },
    { status: 500 }
  );
}
