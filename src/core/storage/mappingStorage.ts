import { SavedMapping } from '../types';

const STORAGE_KEY = 'docos.savedMappings.v1';

function readAll(): SavedMapping[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(isSavedMapping);
  } catch {
    return [];
  }
}
function isSavedMapping(value: unknown): value is SavedMapping {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<SavedMapping>;
  return typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.associations)
    && typeof item.updatedAt === 'string' && typeof item.createdAt === 'string'
    && Array.isArray(item.expectedHeaders) && Array.isArray(item.expectedTags)
    && item.associations.every((entry) => !!entry && typeof entry.targetField === 'string'
      && (entry.sourceColumn === null || typeof entry.sourceColumn === 'string'))
    && item.expectedHeaders.every((entry) => typeof entry === 'string')
    && item.expectedTags.every((entry) => typeof entry === 'string');
}
function writeAll(items: SavedMapping[]): void { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); }

export const mappingStorage = {
  list(): SavedMapping[] { return readAll().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); },
  load(id: string): SavedMapping | null { return readAll().find((item) => item.id === id) ?? null; },
  save(input: Omit<SavedMapping, 'id' | 'createdAt' | 'updatedAt'>, id?: string): SavedMapping {
    const now = new Date().toISOString();
    const items = readAll();
    const previous = id ? items.find((item) => item.id === id) : undefined;
    const idValue = globalThis.crypto?.randomUUID?.() ?? `mapping-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const mapping: SavedMapping = { ...input, id: previous?.id ?? idValue, createdAt: previous?.createdAt ?? now, updatedAt: now };
    writeAll([...items.filter((item) => item.id !== mapping.id), mapping]);
    return mapping;
  },
  importMany(inputs: Array<Omit<SavedMapping, 'id' | 'createdAt' | 'updatedAt'>>): SavedMapping[] {
    const now = new Date().toISOString();
    const imported = inputs.map((input) => ({ ...input, id: globalThis.crypto?.randomUUID?.() ?? `mapping-${Date.now()}-${Math.random().toString(36).slice(2)}`, createdAt: now, updatedAt: now }));
    writeAll([...readAll(), ...imported]);
    return imported;
  },
  duplicate(id: string, name?: string): SavedMapping {
    const original = this.load(id);
    if (!original) throw new Error('O mapeamento selecionado não foi encontrado.');
    return this.save({ name: name?.trim() || `${original.name} (cópia)`, associations: original.associations.map((entry) => ({ ...entry })), expectedHeaders: [...original.expectedHeaders], expectedTags: [...original.expectedTags] });
  },
  delete(id: string): void { writeAll(readAll().filter((item) => item.id !== id)); },
  clear(): void { writeAll([]); },
};
