export interface StoredTemplate {
  id: string;
  name: string;
  originalFileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  original: Blob;
  mappingId?: string;
}

export interface StoredHistoryArtifact {
  id: string;
  historyId: string;
  kind: 'document' | 'batch_zip' | 'audit_report';
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  blob: Blob;
  auditReportText?: string;
}

const DATABASE_NAME = 'docos-local-archive';
const DATABASE_VERSION = 1;
const TEMPLATES = 'templates';
const ARTIFACTS = 'historyArtifacts';
let databasePromise: Promise<IDBDatabase> | null = null;

function createId(prefix: string): string {
  return globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Falha ao acessar o armazenamento local.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('A gravação local foi cancelada.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Falha na gravação local.'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Este navegador não oferece IndexedDB; os arquivos não foram salvos.'));
  if (!databasePromise) databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(TEMPLATES)) database.createObjectStore(TEMPLATES, { keyPath: 'id' });
      if (!database.objectStoreNames.contains(ARTIFACTS)) {
        const store = database.createObjectStore(ARTIFACTS, { keyPath: 'id' });
        store.createIndex('historyId', 'historyId', { unique: false });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => { database.close(); databasePromise = null; };
      resolve(database);
    };
    request.onerror = () => { databasePromise = null; reject(request.error ?? new Error('Não foi possível abrir o armazenamento local.')); };
    request.onblocked = () => { databasePromise = null; reject(new Error('Feche outras abas do DOC.OS para concluir a atualização do armazenamento local.')); }
  });
  return databasePromise;
}

async function put<T>(storeName: string, value: T): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).put(value);
  await transactionDone(transaction);
}

async function get<T>(storeName: string, id: string): Promise<T | null> {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readonly');
  const result = await requestResult(transaction.objectStore(storeName).get(id)) as T | undefined;
  return result ?? null;
}

async function all<T>(storeName: string): Promise<T[]> {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readonly');
  return requestResult(transaction.objectStore(storeName).getAll()) as Promise<T[]>;
}

async function remove(storeName: string, id: string): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readwrite');
  transaction.objectStore(storeName).delete(id);
  await transactionDone(transaction);
}

export const localArchiveStorage = {
  async saveTemplate(input: Omit<StoredTemplate, 'id' | 'createdAt' | 'updatedAt' | 'size'> & { id?: string }): Promise<StoredTemplate> {
    const now = new Date().toISOString();
    const previous = input.id ? await get<StoredTemplate>(TEMPLATES, input.id) : null;
    const item: StoredTemplate = {
      id: previous?.id ?? input.id ?? createId('template'), name: input.name.trim(), originalFileName: input.originalFileName,
      mimeType: input.mimeType || 'application/octet-stream', size: input.original.size, original: input.original,
      mappingId: input.mappingId, createdAt: previous?.createdAt ?? now, updatedAt: now,
    };
    if (!item.name) throw new Error('Informe um nome para o modelo.');
    await put(TEMPLATES, item);
    return item;
  },
  async saveTemplates(inputs: Array<Omit<StoredTemplate, 'id' | 'createdAt' | 'updatedAt' | 'size'>>): Promise<StoredTemplate[]> {
    const database = await openDatabase();
    const transaction = database.transaction(TEMPLATES, 'readwrite');
    const store = transaction.objectStore(TEMPLATES);
    const now = new Date().toISOString();
    const items = inputs.map((input) => ({ ...input, id: createId('template'), size: input.original.size, createdAt: now, updatedAt: now }));
    for (const item of items) store.put(item);
    await transactionDone(transaction);
    return items;
  },
  async listTemplates(): Promise<StoredTemplate[]> { return (await all<StoredTemplate>(TEMPLATES)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); },
  getTemplate(id: string): Promise<StoredTemplate | null> { return get(TEMPLATES, id); },
  async renameTemplate(id: string, name: string): Promise<StoredTemplate> {
    const item = await get<StoredTemplate>(TEMPLATES, id);
    if (!item) throw new Error('O modelo não existe mais no armazenamento local.');
    return this.saveTemplate({ ...item, name: name.trim(), original: item.original, id });
  },
  async duplicateTemplate(id: string, name: string): Promise<StoredTemplate> {
    const item = await get<StoredTemplate>(TEMPLATES, id);
    if (!item) throw new Error('O modelo não existe mais no armazenamento local.');
    return this.saveTemplate({ name: name.trim(), originalFileName: item.originalFileName, mimeType: item.mimeType, original: item.original, mappingId: item.mappingId });
  },
  deleteTemplate(id: string): Promise<void> { return remove(TEMPLATES, id); },
  saveHistoryArtifact(input: Omit<StoredHistoryArtifact, 'id' | 'createdAt' | 'size'> & { id?: string }): Promise<void> {
    const item: StoredHistoryArtifact = { ...input, id: input.id ?? createId('artifact'), size: input.blob.size, createdAt: new Date().toISOString() };
    return put(ARTIFACTS, item);
  },
  async saveHistoryArtifacts(inputs: Array<Omit<StoredHistoryArtifact, 'id' | 'createdAt' | 'size'> & { id?: string }>): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction(ARTIFACTS, 'readwrite');
    const store = transaction.objectStore(ARTIFACTS);
    const createdAt = new Date().toISOString();
    for (const input of inputs) store.put({ ...input, id: input.id ?? createId('artifact'), size: input.blob.size, createdAt });
    await transactionDone(transaction);
  },
  async listHistoryArtifacts(): Promise<StoredHistoryArtifact[]> { return (await all<StoredHistoryArtifact>(ARTIFACTS)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); },
  getHistoryArtifact(id: string): Promise<StoredHistoryArtifact | null> { return get(ARTIFACTS, id); },
  async artifactsForHistory(historyId: string): Promise<StoredHistoryArtifact[]> {
    const database = await openDatabase();
    const transaction = database.transaction(ARTIFACTS, 'readonly');
    return requestResult(transaction.objectStore(ARTIFACTS).index('historyId').getAll(historyId)) as Promise<StoredHistoryArtifact[]>;
  },
  deleteHistoryArtifact(id: string): Promise<void> { return remove(ARTIFACTS, id); },
  async deleteHistoryArtifacts(historyId: string): Promise<void> {
    const artifacts = await this.artifactsForHistory(historyId);
    const database = await openDatabase();
    const transaction = database.transaction(ARTIFACTS, 'readwrite');
    const store = transaction.objectStore(ARTIFACTS);
    for (const artifact of artifacts) store.delete(artifact.id);
    await transactionDone(transaction);
  },
  async clearHistoryArtifacts(): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction(ARTIFACTS, 'readwrite');
    transaction.objectStore(ARTIFACTS).clear();
    await transactionDone(transaction);
  },
  async clearTemplates(): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction(TEMPLATES, 'readwrite');
    transaction.objectStore(TEMPLATES).clear();
    await transactionDone(transaction);
  },
  async clear(): Promise<void> {
    const database = await openDatabase();
    const transaction = database.transaction([TEMPLATES, ARTIFACTS], 'readwrite');
    transaction.objectStore(TEMPLATES).clear();
    transaction.objectStore(ARTIFACTS).clear();
    await transactionDone(transaction);
  },
  async estimate(): Promise<{ usage: number | null; quota: number | null; persistent: boolean | null }> {
    if (typeof navigator === 'undefined') return { usage: null, quota: null, persistent: null };
    const storage = navigator.storage;
    const estimate = storage?.estimate ? await storage.estimate() : undefined;
    let persistent: boolean | null = null;
    try { persistent = storage?.persisted ? await storage.persisted() : null; } catch { persistent = null; }
    return { usage: estimate?.usage ?? null, quota: estimate?.quota ?? null, persistent };
  },
};
